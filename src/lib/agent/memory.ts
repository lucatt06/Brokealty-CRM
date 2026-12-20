import Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@/lib/prisma";
import { getWorkspaceAiKey } from "@/lib/integrations/ai-keys";
import { logAiUsage } from "@/lib/ai-usage";
import { CHANNEL_LABEL_ES } from "./profile";

/** Cuántos mensajes nuevos (en cualquier canal) se acumulan antes de volver a resumir. */
const MIN_NEW_MESSAGES = 6;
const MAX_TRANSCRIPT_MESSAGES = 80;
const SUMMARY_MODEL = "claude-haiku-4-5-20251001";

const SUMMARY_SYSTEM = `Mantienes la memoria de un contacto de una inmobiliaria. Recibes el resumen anterior (si existe) y los mensajes nuevos, con el canal de cada uno (WhatsApp, Instagram, Facebook, llamada, SMS, correo).
Escribe un resumen ACTUALIZADO en español, en viñetas cortas, de máximo 900 caracteres, con SOLO hechos que consten en la conversación:
- Qué busca (tipo, zona, presupuesto, plazo, para vivir o invertir) y lo que ya se le respondió o envió.
- Objeciones, dudas y estado de ánimo.
- Acuerdos, citas y pendientes, indicando por qué canal se habló cada tema ("por Instagram pidió precios", "en la llamada quedó en…").
- Datos que ya dio (nombre, teléfono, correo) para no volver a pedirlos.
No inventes nada. No incluyas saludos ni cortesías. Responde solo con el resumen.`;

/**
 * Actualiza `lead.agentSummary`, la memoria compartida entre canales. Se llama después de cada respuesta del
 * agente; solo hace trabajo cuando hay suficientes mensajes nuevos desde la última vez.
 */
export async function refreshLeadSummary(args: { workspaceId: string; leadId: string; agentId?: string; force?: boolean }): Promise<boolean> {
  const { workspaceId, leadId } = args;
  const lead = await prisma.lead.findFirst({ where: { id: leadId, workspaceId }, select: { agentSummary: true, agentSummaryAt: true } });
  if (!lead) return false;

  const since = lead.agentSummaryAt ?? new Date(0);
  const messages = await prisma.message.findMany({
    where: { conversation: { workspaceId, leadId }, sentAt: { gt: since }, content: { not: "" }, deletedAt: null },
    orderBy: { sentAt: "asc" },
    take: MAX_TRANSCRIPT_MESSAGES,
    select: { direction: true, channel: true, content: true, sentAt: true },
  });
  if (!messages.length || (!args.force && messages.length < MIN_NEW_MESSAGES)) return false;

  const ownKey = await getWorkspaceAiKey(workspaceId, "ANTHROPIC");
  const apiKey = ownKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return false;

  const transcript = messages
    .map((m) => `[${CHANNEL_LABEL_ES[m.channel] ?? m.channel}] ${m.direction === "INBOUND" ? "Cliente" : "Asistente"}: ${m.content.slice(0, 400)}`)
    .join("\n");

  const client = new Anthropic({ apiKey });
  const res = await client.messages.create({
    model: SUMMARY_MODEL,
    max_tokens: 700,
    system: SUMMARY_SYSTEM,
    messages: [
      {
        role: "user",
        content: `RESUMEN ANTERIOR:\n${lead.agentSummary ?? "(ninguno)"}\n\nMENSAJES NUEVOS:\n${transcript}`,
      },
    ],
  });

  const text = res.content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  if (!text) return false;

  await prisma.lead.update({
    where: { id: leadId },
    data: { agentSummary: text.slice(0, 2000), agentSummaryAt: messages[messages.length - 1].sentAt },
  });
  await logAiUsage({
    workspaceId,
    agentId: args.agentId ?? null,
    provider: "ANTHROPIC",
    model: SUMMARY_MODEL,
    inputTokens: res.usage.input_tokens,
    outputTokens: res.usage.output_tokens,
    usedSharedKey: !ownKey,
  });
  return true;
}
