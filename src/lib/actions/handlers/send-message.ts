import { prisma } from "@/lib/prisma";
import type { ActionDefinition } from "../types";
import { deliverOnConversation, ensureLeadConversation, type LeadChannel } from "@/lib/messaging/deliver";

/** Reemplaza variables simples del contacto en el texto ({{nombre}}, {{apellido}}). */
export async function personalizeForLead(text: string, leadId: string | null) {
  if (!leadId || !/\{\{\s*(nombre|apellido|first_name|last_name)\s*\}\}/i.test(text)) return text;
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { firstName: true, lastName: true } });
  return text
    .replace(/\{\{\s*(nombre|first_name)\s*\}\}/gi, lead?.firstName ?? "")
    .replace(/\{\{\s*(apellido|last_name)\s*\}\}/gi, lead?.lastName ?? "");
}

export const sendMessageAction: ActionDefinition = {
  key: "send_message",
  // anthropicSchema presente solo para que el paso autónomo AI_AGENT_STEP pueda
  // usarla si el autor de la automatización la incluye en allowedActionKeys — el
  // agente conversacional normal no la usa (ya responde por su cuenta en el chat).
  anthropicSchema: {
    name: "send_message",
    description: "Envía un mensaje al contacto por el canal de la conversación actual.",
    input_schema: {
      type: "object",
      properties: { content: { type: "string", description: "Texto del mensaje a enviar" } },
      required: ["content"],
    },
  },
  execute: async (rawInput, ctx) => {
    const input = rawInput as { content?: string; channel?: string };
    const raw = String(input.content ?? "").trim();
    if (!raw) return "El contenido del mensaje está vacío.";

    // Sin conversación (p. ej. un lead recién creado desde un formulario) se crea en el canal pedido.
    let conversationId = ctx.conversationId;
    if (!conversationId) {
      if (!ctx.leadId) return "No hay contacto asociado; no se pudo enviar el mensaje.";
      const channel: LeadChannel = input.channel === "EMAIL" ? "email" : "whatsapp";
      const conv = await ensureLeadConversation(ctx.workspaceId, ctx.leadId, channel);
      if ("error" in conv) return `No enviado: ${conv.error}`;
      conversationId = conv.conversationId;
    }

    const content = await personalizeForLead(raw, ctx.leadId);
    // Mismo mecanismo que sleepOnManualMessage pero para mensajes de automatización ("mensaje de workflow").
    const r = await deliverOnConversation({
      workspaceId: ctx.workspaceId,
      conversationId,
      text: content,
      sleepOn: "workflow",
      activityPrefix: ctx.automationId ? "Automatización" : undefined,
    });
    return r.ok ? "Mensaje enviado." : `No enviado: ${r.error}`;
  },
};
