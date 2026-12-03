import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { deliverToLead, type LeadChannel } from "@/lib/messaging/deliver";
import { personalizeForLead } from "@/lib/actions/handlers/send-message";
import { dndChannelFor } from "@/lib/leads/dnd";

export type CampaignAudience = { tagIds?: string[]; stageNames?: string[] };

/** Pausa entre mensajes para no disparar el anti-spam de WhatsApp (se puede ajustar con CAMPAIGN_SEND_DELAY_MS). */
const SEND_DELAY_MS = Number(process.env.CAMPAIGN_SEND_DELAY_MS ?? 1500);
/** Una campaña en ENVIANDO sin actividad por este tiempo se considera interrumpida (reinicio del servidor) y se retoma. */
const STALE_SENDING_MS = 10 * 60_000;

export function parseAudience(value: unknown): CampaignAudience {
  const v = (value ?? {}) as Record<string, unknown>;
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string" && s.length > 0) : []);
  return { tagIds: strings(v.tagIds), stageNames: strings(v.stageNames) };
}

export function campaignLeadChannel(channel: string): LeadChannel | null {
  if (channel === "EMAIL") return "email";
  if (channel === "WHATSAPP_PERSONAL" || channel === "WHATSAPP") return "whatsapp";
  return null;
}

/** Filtro de leads de la audiencia: activos, con el dato de contacto del canal y sin "No molestar" en ese canal. */
export function audienceWhere(workspaceId: string, channel: LeadChannel, audience: CampaignAudience): Prisma.LeadWhereInput {
  const dnd = dndChannelFor(channel === "email" ? "EMAIL" : "WHATSAPP_PERSONAL");
  return {
    workspaceId,
    isActive: true,
    ...(channel === "email" ? { email: { not: null } } : { OR: [{ phone: { not: "" } }, { AND: [{ whatsapp: { not: null } }, { whatsapp: { not: "" } }] }] }),
    ...(dnd ? { NOT: { dndChannels: { has: dnd } } } : {}),
    ...(audience.tagIds?.length ? { tags: { some: { id: { in: audience.tagIds } } } } : {}),
    ...(audience.stageNames?.length
      ? { deals: { some: { status: "OPEN", stage: { name: { in: audience.stageNames } } } } }
      : {}),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Envía una campaña ya marcada como ENVIANDO. Se detiene si la pausan o cancelan a mitad de camino. */
export async function runCampaign(campaignId: string) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign || campaign.status !== "ENVIANDO") return { sent: 0, failed: 0 };
  const channel = campaignLeadChannel(campaign.channel);
  if (!channel) {
    await prisma.campaign.update({ where: { id: campaignId }, data: { status: "CANCELADA" } });
    return { sent: 0, failed: 0 };
  }

  const leads = await prisma.lead.findMany({
    where: { ...audienceWhere(campaign.workspaceId, channel, parseAudience(campaign.audience)), campaignRecipients: { none: { campaignId } } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });

  let sent = 0;
  let failed = 0;
  for (let i = 0; i < leads.length; i++) {
    // Cada 5 envíos se revisa si la pausaron o cancelaron desde la pantalla.
    if (i % 5 === 0 && i > 0) {
      const current = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
      if (current?.status !== "ENVIANDO") return { sent, failed };
    }
    const lead = leads[i];
    const text = await personalizeForLead(campaign.content, lead.id);
    const r = await deliverToLead({
      workspaceId: campaign.workspaceId,
      leadId: lead.id,
      channel,
      text,
      subject: campaign.subject ?? undefined,
      sleepOn: "workflow",
      activityPrefix: `Campaña "${campaign.name}"`,
    }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Error inesperado." }));

    await prisma.$transaction([
      prisma.campaignRecipient.upsert({
        where: { campaignId_leadId: { campaignId, leadId: lead.id } },
        create: { campaignId, leadId: lead.id, status: r.ok ? "SENT" : "FAILED", error: r.ok ? null : r.error },
        update: { status: r.ok ? "SENT" : "FAILED", error: r.ok ? null : r.error },
      }),
      prisma.campaign.update({
        where: { id: campaignId },
        data: { totalSent: { increment: 1 }, ...(r.ok ? { delivered: { increment: 1 } } : { failed: { increment: 1 } }) },
      }),
    ]);
    if (r.ok) sent++;
    else failed++;
    if (channel === "whatsapp" && SEND_DELAY_MS > 0 && i < leads.length - 1) await sleep(SEND_DELAY_MS);
  }

  await prisma.campaign.updateMany({
    where: { id: campaignId, status: "ENVIANDO" },
    data: { status: "COMPLETADA", sentAt: new Date() },
  });
  return { sent, failed };
}

/** Reclama y envía las campañas programadas que ya vencieron (y retoma las interrumpidas). */
export async function runDueCampaigns() {
  const now = new Date();
  const due = await prisma.campaign.findMany({
    where: {
      OR: [
        { status: "PROGRAMADA", scheduledAt: { lte: now } },
        { status: "ENVIANDO", updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } },
      ],
    },
    select: { id: true, status: true },
  });
  const results: { id: string; sent: number; failed: number }[] = [];
  for (const c of due) {
    // Reclamo atómico: si otra ejecución ya la tomó, count = 0 y se salta.
    const { count } = await prisma.campaign.updateMany({
      where: { id: c.id, status: c.status, ...(c.status === "ENVIANDO" ? { updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } } : {}) },
      data: { status: "ENVIANDO" },
    });
    if (!count) continue;
    results.push({ id: c.id, ...(await runCampaign(c.id)) });
  }
  return { campaigns: results.length, results };
}
