"use server";

import { safeAction, UserError } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { parseWorkspaceDate } from "@/lib/dates";
import { audienceWhere, campaignLeadChannel, parseAudience, runCampaign, type CampaignAudience } from "@/lib/jobs/run-campaigns";

export type CampaignType = "BROADCAST" | "SEQUENCE" | "TRIGGER";
export type CampaignStatus = "BORRADOR" | "PROGRAMADA" | "ENVIANDO" | "COMPLETADA" | "PAUSADA" | "CANCELADA";
/** Canales que hoy se pueden enviar de verdad desde una campaña. */
export type CampaignChannel = "WHATSAPP_PERSONAL" | "EMAIL";
const SENDABLE_CHANNELS: readonly string[] = ["WHATSAPP_PERSONAL", "EMAIL"];

type CampaignInput = {
  name: string; type: CampaignType; channel: CampaignChannel; subject: string | null; content: string;
  scheduledAt: string | null; audience?: CampaignAudience;
};

async function listCampaigns__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const campaigns = await prisma.campaign.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
  });
  // Respondidos: contactos a los que se les envió y que escribieron después del envío.
  const replied = campaigns.length
    ? await prisma.$queryRaw<{ campaignId: string; n: bigint }[]>`
        SELECT r."campaignId", COUNT(DISTINCT r."leadId") AS n
        FROM campaign_recipients r
        JOIN conversations c ON c."leadId" = r."leadId"
        JOIN messages m ON m."conversationId" = c.id AND m.direction = 'INBOUND' AND m."sentAt" > r."createdAt"
        WHERE r.status = 'SENT' AND r."campaignId" IN (${Prisma.join(campaigns.map((c) => c.id))})
        GROUP BY r."campaignId"`
    : [];
  const repliedBy = new Map(replied.map((r) => [r.campaignId, Number(r.n)]));
  return campaigns.map((c) => ({
    ...c,
    audience: parseAudience(c.audience),
    replied: repliedBy.get(c.id) ?? 0,
    scheduledAt: c.scheduledAt?.toISOString() ?? null,
    sentAt: c.sentAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }));
}

async function validateInput(workspaceId: string, data: CampaignInput) {
  if (!data.name?.trim()) throw new UserError("El nombre es obligatorio.");
  if (!data.content?.trim()) throw new UserError("El contenido del mensaje es obligatorio.");
  if (!SENDABLE_CHANNELS.includes(data.channel)) throw new UserError("Ese canal todavía no se puede usar en campañas.");
  if (data.channel === "EMAIL" && !data.subject?.trim()) throw new UserError("El asunto es obligatorio para campañas por email.");
  const audience = parseAudience(data.audience);
  if (audience.tagIds?.length) {
    const n = await prisma.tag.count({ where: { workspaceId, id: { in: audience.tagIds } } });
    if (n !== audience.tagIds.length) throw new UserError("Alguna etiqueta de la audiencia no existe.");
  }
  return audience;
}

async function scheduleFields(data: CampaignInput, workspaceId: string) {
  const scheduledAt = data.scheduledAt ? await parseWorkspaceDate(data.scheduledAt, workspaceId) : null;
  if (scheduledAt && scheduledAt.getTime() < Date.now() - 60_000) throw new UserError("La fecha programada ya pasó. Usa \"Enviar ahora\" o elige una fecha futura.");
  return { scheduledAt, status: (scheduledAt ? "PROGRAMADA" : "BORRADOR") as CampaignStatus };
}

async function createCampaign__impl(workspaceId: string, data: CampaignInput) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const audience = await validateInput(workspaceId, data);
  const { scheduledAt, status } = await scheduleFields(data, workspaceId);
  const created = await prisma.campaign.create({
    data: {
      workspaceId,
      name: data.name.trim(),
      type: "BROADCAST",
      channel: data.channel,
      subject: data.channel === "EMAIL" ? data.subject?.trim() || null : null,
      content: data.content.trim(),
      audience: audience as Prisma.InputJsonValue,
      scheduledAt,
      status,
    },
    select: { id: true },
  });
  revalidatePath("/campanas");
  return created;
}

async function updateCampaign__impl(id: string, data: CampaignInput) {
  const ctx = await requireAdminCtx();
  await assertOwns("campaign", id, ctx.workspace.id);
  const current = await prisma.campaign.findUnique({ where: { id }, select: { status: true } });
  if (!current || !["BORRADOR", "PROGRAMADA", "PAUSADA"].includes(current.status)) throw new UserError("Esta campaña ya no se puede editar.");
  const audience = await validateInput(ctx.workspace.id, data);
  const { scheduledAt, status } = await scheduleFields(data, ctx.workspace.id);
  await prisma.campaign.update({
    where: { id },
    data: {
      name: data.name.trim(),
      channel: data.channel,
      subject: data.channel === "EMAIL" ? data.subject?.trim() || null : null,
      content: data.content.trim(),
      audience: audience as Prisma.InputJsonValue,
      scheduledAt,
      // Una pausada sigue pausada hasta que la reanuden; las demás quedan programadas o en borrador según la fecha.
      ...(current.status === "PAUSADA" ? {} : { status }),
    },
  });
  revalidatePath("/campanas");
}

/** Cuántos contactos recibirían la campaña (activos, con el dato de contacto y sin "No molestar"). */
async function previewCampaignAudience__impl(workspaceId: string, channel: CampaignChannel, audience: CampaignAudience) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const leadChannel = campaignLeadChannel(channel);
  if (!leadChannel) return { count: 0 };
  return { count: await prisma.lead.count({ where: audienceWhere(workspaceId, leadChannel, parseAudience(audience)) }) };
}

/** Empieza a enviar ya. El envío sigue en segundo plano; la pantalla muestra el avance al refrescar. */
async function sendCampaignNow__impl(id: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("campaign", id, ctx.workspace.id);
  const { count } = await prisma.campaign.updateMany({
    where: { id, status: { in: ["BORRADOR", "PROGRAMADA", "PAUSADA"] } },
    data: { status: "ENVIANDO", scheduledAt: new Date() },
  });
  if (!count) throw new UserError("Esta campaña ya se envió o está enviándose.");
  void runCampaign(id).catch((e) => console.error("[campañas] fallo enviando", id, e));
  revalidatePath("/campanas");
}

async function setCampaignStatus__impl(id: string, status: Extract<CampaignStatus, "PAUSADA" | "PROGRAMADA" | "CANCELADA">) {
  const ctx = await requireAdminCtx();
  await assertOwns("campaign", id, ctx.workspace.id);
  const current = await prisma.campaign.findUnique({ where: { id }, select: { status: true, scheduledAt: true } });
  if (!current) throw new UserError("Campaña no encontrada.");
  if (current.status === "COMPLETADA" || current.status === "CANCELADA") throw new UserError("Esta campaña ya terminó.");
  if (status === "PROGRAMADA" && !current.scheduledAt) throw new UserError("Ponle una fecha o usa \"Enviar ahora\".");
  await prisma.campaign.update({ where: { id }, data: { status } });
  revalidatePath("/campanas");
}

async function deleteCampaign__impl(id: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("campaign", id, ctx.workspace.id);
  await prisma.campaign.delete({ where: { id } });
  revalidatePath("/campanas");
}

export async function listCampaigns(...args: Parameters<typeof listCampaigns__impl>) { return safeAction(() => listCampaigns__impl(...args)); }
export async function createCampaign(...args: Parameters<typeof createCampaign__impl>) { return safeAction(() => createCampaign__impl(...args)); }
export async function updateCampaign(...args: Parameters<typeof updateCampaign__impl>) { return safeAction(() => updateCampaign__impl(...args)); }
export async function previewCampaignAudience(...args: Parameters<typeof previewCampaignAudience__impl>) { return safeAction(() => previewCampaignAudience__impl(...args)); }
export async function sendCampaignNow(...args: Parameters<typeof sendCampaignNow__impl>) { return safeAction(() => sendCampaignNow__impl(...args)); }
export async function setCampaignStatus(...args: Parameters<typeof setCampaignStatus__impl>) { return safeAction(() => setCampaignStatus__impl(...args)); }
export async function deleteCampaign(...args: Parameters<typeof deleteCampaign__impl>) { return safeAction(() => deleteCampaign__impl(...args)); }
