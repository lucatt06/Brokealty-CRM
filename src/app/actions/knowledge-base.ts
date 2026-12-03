"use server";

import { safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";

type KnowledgeItemType = "TEXTO" | "PREGUNTA_FRECUENTE" | "ARCHIVO" | "URL" | "TABLA";

// ── Bases de conocimiento ──────────────────────────────────
async function listKnowledgeBases__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const bases = await prisma.knowledgeBase.findMany({
    where: { workspaceId },
    include: { _count: { select: { items: true } } },
    orderBy: { createdAt: "desc" },
  });
  return bases;
}

async function createKnowledgeBase__impl(workspaceId: string, name: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const kb = await prisma.knowledgeBase.create({ data: { workspaceId, name } });
  revalidatePath("/agentes");
  return kb;
}

async function renameKnowledgeBase__impl(id: string, name: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("knowledgeBase", id, ctx.workspace.id);
  await prisma.knowledgeBase.update({ where: { id }, data: { name } });
  revalidatePath("/agentes");
}

async function deleteKnowledgeBase__impl(id: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("knowledgeBase", id, ctx.workspace.id);
  await prisma.knowledgeBase.delete({ where: { id } });
  // Desvincular de cualquier agente que la tuviera adjunta
  const agents = await prisma.aIAgent.findMany({ where: { workspaceId: ctx.workspace.id, knowledgeBaseIds: { has: id } } });
  await Promise.all(
    agents.map((a) =>
      prisma.aIAgent.update({
        where: { id: a.id },
        data: { knowledgeBaseIds: a.knowledgeBaseIds.filter((k) => k !== id) },
      })
    )
  );
  revalidatePath("/agentes");
}

// ── Fuentes de conocimiento ─────────────────────────────────
async function addKnowledgeItem__impl(knowledgeBaseId: string, data: {
  type: KnowledgeItemType;
  title: string;
  content?: string | null;
  fileUrl?: string | null;
  sourceUrl?: string | null;
}) {
  const ctx = await requireAdminCtx();
  await assertOwns("knowledgeBase", knowledgeBaseId, ctx.workspace.id);
  const item = await prisma.knowledgeBaseItem.create({
    data: {
      knowledgeBaseId,
      type: data.type,
      title: data.title,
      content: data.content || null,
      fileUrl: data.fileUrl || null,
      sourceUrl: data.sourceUrl || null,
    },
  });
  await prisma.knowledgeBase.update({ where: { id: knowledgeBaseId }, data: { updatedAt: new Date() } });
  revalidatePath(`/agentes/knowledge-base/${knowledgeBaseId}`);
  revalidatePath("/agentes");
  return item;
}

async function removeKnowledgeItem__impl(id: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("knowledgeItem", id, ctx.workspace.id);
  const item = await prisma.knowledgeBaseItem.delete({ where: { id } });
  revalidatePath(`/agentes/knowledge-base/${item.knowledgeBaseId}`);
  revalidatePath("/agentes");
}

// ── Asignación a agentes ────────────────────────────────────
async function setAgentKnowledgeBases__impl(agentId: string, knowledgeBaseIds: string[]) {
  const ctx = await requireAdminCtx();
  await assertOwns("agent", agentId, ctx.workspace.id);
  await assertOwns("knowledgeBase", knowledgeBaseIds, ctx.workspace.id);
  await prisma.aIAgent.update({ where: { id: agentId }, data: { knowledgeBaseIds } });
  revalidatePath(`/agentes/${agentId}`);
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function listKnowledgeBases(...args: Parameters<typeof listKnowledgeBases__impl>) { return safeAction(() => listKnowledgeBases__impl(...args)); }
export async function createKnowledgeBase(...args: Parameters<typeof createKnowledgeBase__impl>) { return safeAction(() => createKnowledgeBase__impl(...args)); }
export async function renameKnowledgeBase(...args: Parameters<typeof renameKnowledgeBase__impl>) { return safeAction(() => renameKnowledgeBase__impl(...args)); }
export async function deleteKnowledgeBase(...args: Parameters<typeof deleteKnowledgeBase__impl>) { return safeAction(() => deleteKnowledgeBase__impl(...args)); }
export async function addKnowledgeItem(...args: Parameters<typeof addKnowledgeItem__impl>) { return safeAction(() => addKnowledgeItem__impl(...args)); }
export async function removeKnowledgeItem(...args: Parameters<typeof removeKnowledgeItem__impl>) { return safeAction(() => removeKnowledgeItem__impl(...args)); }
export async function setAgentKnowledgeBases(...args: Parameters<typeof setAgentKnowledgeBases__impl>) { return safeAction(() => setAgentKnowledgeBases__impl(...args)); }
