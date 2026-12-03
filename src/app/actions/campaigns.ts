"use server";

import { safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { parseWorkspaceDate } from "@/lib/dates";

export type CampaignType = "BROADCAST" | "SEQUENCE" | "TRIGGER";
export type CampaignStatus = "BORRADOR" | "PROGRAMADA" | "ENVIANDO" | "COMPLETADA" | "PAUSADA" | "CANCELADA";
export type CampaignChannel = "WHATSAPP" | "WHATSAPP_PERSONAL" | "FACEBOOK" | "INSTAGRAM" | "SMS" | "EMAIL";

async function listCampaigns__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const rows = await prisma.campaign.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((c) => ({
    ...c,
    scheduledAt: c.scheduledAt?.toISOString() ?? null,
    sentAt: c.sentAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }));
}

async function createCampaign__impl(workspaceId: string, data: {
  name: string; type: CampaignType; channel: CampaignChannel; subject: string | null; content: string; scheduledAt: string | null;
}) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  await prisma.campaign.create({
    data: {
      workspaceId,
      name: data.name,
      type: data.type,
      channel: data.channel,
      subject: data.subject,
      content: data.content,
      scheduledAt: data.scheduledAt ? await parseWorkspaceDate(data.scheduledAt, ctx.workspace.id) : null,
      status: data.scheduledAt ? "PROGRAMADA" : "BORRADOR",
    },
  });
  revalidatePath("/campanas");
}

async function updateCampaign__impl(id: string, data: {
  name: string; type: CampaignType; channel: CampaignChannel; subject: string | null; content: string; scheduledAt: string | null;
}) {
  const ctx = await requireAdminCtx();
  await assertOwns("campaign", id, ctx.workspace.id);
  await prisma.campaign.update({
    where: { id },
    data: {
      name: data.name,
      type: data.type,
      channel: data.channel,
      subject: data.subject,
      content: data.content,
      scheduledAt: data.scheduledAt ? await parseWorkspaceDate(data.scheduledAt, ctx.workspace.id) : null,
    },
  });
  revalidatePath("/campanas");
}

async function setCampaignStatus__impl(id: string, status: Extract<CampaignStatus, "PAUSADA" | "PROGRAMADA" | "CANCELADA">) {
  const ctx = await requireAdminCtx();
  await assertOwns("campaign", id, ctx.workspace.id);
  await prisma.campaign.update({ where: { id }, data: { status } });
  revalidatePath("/campanas");
}

async function deleteCampaign__impl(id: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("campaign", id, ctx.workspace.id);
  await prisma.campaign.delete({ where: { id } });
  revalidatePath("/campanas");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function listCampaigns(...args: Parameters<typeof listCampaigns__impl>) { return safeAction(() => listCampaigns__impl(...args)); }
export async function createCampaign(...args: Parameters<typeof createCampaign__impl>) { return safeAction(() => createCampaign__impl(...args)); }
export async function updateCampaign(...args: Parameters<typeof updateCampaign__impl>) { return safeAction(() => updateCampaign__impl(...args)); }
export async function setCampaignStatus(...args: Parameters<typeof setCampaignStatus__impl>) { return safeAction(() => setCampaignStatus__impl(...args)); }
export async function deleteCampaign(...args: Parameters<typeof deleteCampaign__impl>) { return safeAction(() => deleteCampaign__impl(...args)); }
