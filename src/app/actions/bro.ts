"use server";

import Anthropic from "@anthropic-ai/sdk";
import { assertOwns, requireCtx } from "@/lib/auth/guards";
import { rateLimit } from "@/lib/auth/rate-limit";
import { prisma } from "@/lib/prisma";
import { BRO_MODEL } from "@/lib/bro/model";
import { getWorkspaceAiKey } from "@/lib/integrations/ai-keys";
import { runToolCallingLoop } from "@/lib/agent/tool-loop";
import { buildLeadContext, buildWorkspaceContext } from "@/lib/bro/context";
import { buildBroPrompt, buildGeneralBroPrompt } from "@/lib/bro/prompt";
import { broTools, runBroTool } from "@/lib/bro/tools";
import {
  TOOLS_OVERHEAD, compactSession, compactThreshold, estimateTokens, loadSession, messagesChars,
  runInSession, sessionKey, toModelMessages,
} from "@/lib/bro/session";

export type BroEntry = { id: string; role: "user" | "assistant" | "summary"; content: string; drafts: string[]; actions: string[] };
export type BroResult =
  | { ok: true; entries: BroEntry[]; threadId?: string }
  | { ok: false; error: string };

const MAX_INPUT_CHARS = 4000;
const SCREEN_TURNS = 150; // lo que se muestra al abrir la pestaña

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const toEntry = (m: { id: string; role: string; content: string; drafts: unknown; actions: unknown }): BroEntry => ({
  id: m.id, role: m.role === "assistant" ? "assistant" : m.role === "summary" ? "summary" : "user", content: m.content, drafts: strings(m.drafts), actions: strings(m.actions),
});

/** Sesión guardada de este usuario con Bro sobre este contacto (memoria propia de cada cliente). */
export async function getBroHistory(leadId: string | null, threadId: string | null = null): Promise<BroResult> {
  const ctx = await requireCtx();
  if (leadId !== null && typeof leadId !== "string") return { ok: false, error: "Solicitud no válida." };
  if (leadId) await assertOwns("lead", leadId, ctx.workspace.id);
  if (threadId !== null && !(await ownsThread(threadId, ctx.workspace.id, ctx.user.id))) return { ok: false, error: "Conversación no encontrada." };
  const rows = await prisma.broMessage.findMany({
    where: { workspaceId: ctx.workspace.id, leadId, threadId, userId: ctx.user.id },
    orderBy: { createdAt: "desc" }, take: SCREEN_TURNS,
  });
  return { ok: true, entries: rows.reverse().map(toEntry), ...(threadId ? { threadId } : {}) };
}

const ownsThread = async (threadId: unknown, workspaceId: string, userId: string) =>
  typeof threadId === "string" && !!(await prisma.broThread.findFirst({ where: { id: threadId, workspaceId, userId }, select: { id: true } }));

export type BroThreadItem = { id: string; title: string; updatedAt: string };

/** Historial de conversaciones generales de este usuario (la más reciente primero). */
export async function listBroThreads(): Promise<BroThreadItem[]> {
  const ctx = await requireCtx();
  const rows = await prisma.broThread.findMany({
    where: { workspaceId: ctx.workspace.id, userId: ctx.user.id }, orderBy: { updatedAt: "desc" }, take: 100,
    select: { id: true, title: true, updatedAt: true },
  });
  return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updatedAt.toISOString() }));
}

export async function deleteBroThread(threadId: string): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requireCtx();
  if (!(await ownsThread(threadId, ctx.workspace.id, ctx.user.id))) return { ok: false, error: "Conversación no encontrada." };
  await prisma.broThread.deleteMany({ where: { id: threadId, workspaceId: ctx.workspace.id, userId: ctx.user.id } });
  return { ok: true };
}

/**
 * Habla con Bro sobre un contacto. El workspace sale de la sesión, el lead se verifica antes de leer nada, y la memoria
 * de la charla vive en la base de datos (no en el navegador, que no es de fiar).
 */
export async function askBro(leadId: string | null, conversationId: string | null, message: string, threadId: string | null = null): Promise<BroResult> {
  const ctx = await requireCtx();
  if ((leadId !== null && typeof leadId !== "string") || typeof message !== "string") return { ok: false, error: "Solicitud no válida." };
  if (leadId) await assertOwns("lead", leadId, ctx.workspace.id);
  if (conversationId) await assertOwns("conversation", conversationId, ctx.workspace.id);

  const text = message.trim().slice(0, MAX_INPUT_CHARS);
  if (!text) return { ok: false, error: "Escribe algo para Bro." };
  if (!rateLimit(`bro:${ctx.user.id}`, 30, 60_000)) return { ok: false, error: "Vas muy rápido. Espera un momento." };

  const apiKey = (await getWorkspaceAiKey(ctx.workspace.id, "ANTHROPIC")) ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { ok: false, error: "Bro todavía no tiene su llave de IA. Agrega la API key de Anthropic en Integraciones." };

  // Charla general: cada conversación del historial es una sesión aparte. Si no hay hilo todavía, se crea con el primer mensaje.
  if (leadId && threadId) return { ok: false, error: "Solicitud no válida." };
  if (threadId !== null && !(await ownsThread(threadId, ctx.workspace.id, ctx.user.id))) return { ok: false, error: "Conversación no encontrada." };
  let createdThread = false;
  if (!leadId && !threadId) {
    createdThread = true;
    const t = await prisma.broThread.create({ data: { workspaceId: ctx.workspace.id, userId: ctx.user.id, title: text.replace(/\s+/g, " ").slice(0, 60) } });
    threadId = t.id;
  }
  const key = sessionKey(ctx.workspace.id, leadId, ctx.user.id, threadId);
  const threadIdFinal = threadId;
  const workspaceId = ctx.workspace.id;
  const userId = ctx.user.id;
  const userName = ctx.user.name ?? "el equipo";
  const workspaceName = ctx.workspace.name;
  const model = BRO_MODEL;
  const client = new Anthropic({ apiKey });

  // Todo pasa por la cola de la sesión: si Bro está respondiendo o compactando, este mensaje espera su turno y sigue después.
  return runInSession(key, async (): Promise<BroResult> => {
    const system = leadId
      ? buildBroPrompt({ workspaceName, userName, leadContext: await buildLeadContext(workspaceId, leadId) })
      : buildGeneralBroPrompt({ workspaceName, userName, overview: await buildWorkspaceContext(workspaceId) });
    const threshold = compactThreshold();
    const fixedTokens = estimateTokens(system.length) + TOOLS_OVERHEAD + estimateTokens(text.length);

    let state = await loadSession(workspaceId, leadId, userId, threadIdFinal);
    let memory = toModelMessages(state);
    // Si con este mensaje se pasa del 50 %: se compacta ANTES de responder (el mensaje del usuario queda en cola) y luego se sigue.
    if (fixedTokens + estimateTokens(messagesChars(memory)) >= threshold) {
      const done = await compactSession({ client, model, workspaceId, leadId, userId, threadId: threadIdFinal });
      state = await loadSession(workspaceId, leadId, userId, threadIdFinal);
      // Plan B si no se pudo compactar: recortar lo más viejo para no pasarse de la ventana.
      memory = done ? toModelMessages(state) : toModelMessages(state, Math.max(0, (threshold - fixedTokens) * 3.2));
    }
    const messages: Anthropic.Messages.MessageParam[] = [...memory, { role: "user", content: text }];

    const drafts: string[] = [];
    const actions: string[] = [];
    const actionLeads: { text: string; leadId: string }[] = [];
    // En la charla general el contacto cambia cuando Bro abre una ficha (open_lead); las acciones quedan registradas en ESE contacto.
    const bctx = { workspaceId, leadId, conversationId };
    let reply: string;
    let lastInputTokens = 0;
    try {
      const result = await runToolCallingLoop({
        client,
        model,
        // cache_control: el contexto del cliente + memoria se reutilizan entre turnos seguidos (mucho más barato).
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools: broTools(!leadId),
        messages,
        maxIterations: 6,
        executeToolCall: async (block) => {
          const r = await runBroTool(block.name, block.input, bctx);
          if (r.draft) drafts.push(r.draft);
          if (r.action) { actions.push(r.action); if (bctx.leadId) actionLeads.push({ text: r.action, leadId: bctx.leadId }); }
          return { content: r.content };
        },
      });
      reply = result.finalText || (drafts.length ? "Te dejé un borrador abajo." : "Listo.");
      lastInputTokens = result.lastInputTokens;
    } catch (e) {
      // Si la conversación se acababa de crear con este mensaje y falló, no se deja un hilo vacío en el historial.
      if (createdThread && threadIdFinal) await prisma.broThread.deleteMany({ where: { id: threadIdFinal, workspaceId } }).catch(() => {});
      return { ok: false, error: e instanceof Error ? e.message : "Bro no pudo responder." };
    }

    // Se guarda el intercambio completo solo si Bro respondió (así la memoria nunca queda con un turno huérfano).
    const t0 = Date.now();
    await prisma.broMessage.createMany({
      data: [
        { workspaceId, leadId, threadId: threadIdFinal, userId, role: "user", content: text, createdAt: new Date(t0) },
        { workspaceId, leadId, threadId: threadIdFinal, userId, role: "assistant", content: reply, drafts, actions, createdAt: new Date(t0 + 1) },
      ],
    });
    const byLead = new Map<string, string[]>();
    for (const a of actionLeads) byLead.set(a.leadId, [...(byLead.get(a.leadId) ?? []), a.text]);
    for (const [lid, texts] of byLead) {
      await prisma.activity.create({
        data: { workspaceId, leadId: lid, type: "NOTE_ADDED", description: `Bro (a pedido de ${userName}): ${texts.join(" · ")}`.slice(0, 1000) },
      }).catch(() => {});
    }

    // Con el tamaño REAL del contexto en esta respuesta: si llegó al 50 %, se compacta ya mismo (en segundo plano).
    // Se encola detrás de este turno; si el usuario escribe mientras tanto, su mensaje espera a que termine.
    if (lastInputTokens >= threshold) {
      void runInSession(key, () => compactSession({ client, model, workspaceId, leadId, userId, threadId: threadIdFinal }));
    }
    if (threadIdFinal) await prisma.broThread.updateMany({ where: { id: threadIdFinal, workspaceId }, data: { updatedAt: new Date() } });
    return getBroHistory(leadId, threadIdFinal);
  });
}
