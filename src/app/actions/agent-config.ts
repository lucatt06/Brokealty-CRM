"use server";

import { safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { ensureBuiltInToolsFor } from "@/lib/agent/builtin-tools";

type JsonObj = Record<string, unknown>;
type ToolCategory = "PLATFORM" | "EXTRACTION" | "TRANSFER" | "ADD_TAG" | "REMOVE_TAG" | "CUSTOM" | "WORKFLOWS";

async function saveActionConfig__impl(agentId: string, actionKey: string, config: JsonObj) {
  const ctx = await requireAdminCtx();
  await assertOwns("agent", agentId, ctx.workspace.id);
  const agent = await prisma.aIAgent.findUnique({ where: { id: agentId }, select: { actionsConfig: true, actions: true } });
  const currentConfig = (agent?.actionsConfig as JsonObj) ?? {};
  const actions = agent?.actions ?? [];
  const nextActions = actions.includes(actionKey) ? actions : [...actions, actionKey];

  await prisma.aIAgent.update({
    where: { id: agentId },
    data: {
      actionsConfig: { ...currentConfig, [actionKey]: config } as Prisma.InputJsonValue,
      actions: nextActions,
    },
  });
  revalidatePath("/agentes");
}

async function removeActionConfig__impl(agentId: string, actionKey: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("agent", agentId, ctx.workspace.id);
  const agent = await prisma.aIAgent.findUnique({ where: { id: agentId }, select: { actionsConfig: true, actions: true } });
  const currentConfig = { ...((agent?.actionsConfig as JsonObj) ?? {}) };
  delete currentConfig[actionKey];
  const actions = (agent?.actions ?? []).filter((a) => a !== actionKey);

  await prisma.aIAgent.update({
    where: { id: agentId },
    data: {
      actionsConfig: currentConfig as Prisma.InputJsonValue,
      actions,
    },
  });
  revalidatePath("/agentes");
}

async function updateConversationSummary__impl(agentId: string, enabled: boolean, config: JsonObj) {
  const ctx = await requireAdminCtx();
  await assertOwns("agent", agentId, ctx.workspace.id);
  await prisma.aIAgent.update({
    where: { id: agentId },
    data: { conversationSummaryEnabled: enabled, conversationSummaryConfig: config as Prisma.InputJsonValue },
  });
  revalidatePath("/agentes");
}

async function setAssignedTools__impl(agentId: string, toolIds: string[]) {
  const ctx = await requireAdminCtx();
  await assertOwns("agent", agentId, ctx.workspace.id);
  await assertOwns("agentTool", toolIds, ctx.workspace.id);
  await prisma.aIAgent.update({ where: { id: agentId }, data: { assignedToolIds: toolIds } });
  revalidatePath("/agentes");
}

// ── Tool Kit ───────────────────────────────────────────────

async function ensureBuiltInTools__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  await ensureBuiltInToolsFor(workspaceId);
}

async function createCustomTool__impl(workspaceId: string, data: {
  name: string; description: string; category: ToolCategory; examplePrompt?: string | null;
}) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const key = `custom_${data.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40)}_${Date.now()}`;
  const tool = await prisma.agentTool.create({
    data: {
      workspaceId,
      key,
      name: data.name,
      description: data.description,
      category: data.category,
      examplePrompt: data.examplePrompt || null,
      isBuiltIn: false,
    },
  });
  revalidatePath("/agentes");
  return tool;
}

async function deleteCustomTool__impl(id: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("agentTool", id, ctx.workspace.id);
  await prisma.agentTool.delete({ where: { id } });
  revalidatePath("/agentes");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function saveActionConfig(...args: Parameters<typeof saveActionConfig__impl>) { return safeAction(() => saveActionConfig__impl(...args)); }
export async function removeActionConfig(...args: Parameters<typeof removeActionConfig__impl>) { return safeAction(() => removeActionConfig__impl(...args)); }
export async function updateConversationSummary(...args: Parameters<typeof updateConversationSummary__impl>) { return safeAction(() => updateConversationSummary__impl(...args)); }
export async function setAssignedTools(...args: Parameters<typeof setAssignedTools__impl>) { return safeAction(() => setAssignedTools__impl(...args)); }
export async function ensureBuiltInTools(...args: Parameters<typeof ensureBuiltInTools__impl>) { return safeAction(() => ensureBuiltInTools__impl(...args)); }
export async function createCustomTool(...args: Parameters<typeof createCustomTool__impl>) { return safeAction(() => createCustomTool__impl(...args)); }
export async function deleteCustomTool(...args: Parameters<typeof deleteCustomTool__impl>) { return safeAction(() => deleteCustomTool__impl(...args)); }
