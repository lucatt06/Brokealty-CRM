import { prisma } from "@/lib/prisma";
import { sendOutboundWhatsApp } from "@/lib/messaging/send-outbound";
import { getWorkspaceWhatsAppCloudConfig } from "@/lib/integrations/whatsapp-cloud-config";
import { getWorkspaceResendConfig } from "@/lib/integrations/resend-config";
import { sendEmail } from "@/lib/resend/client";
import { isLeadDnd } from "@/lib/leads/dnd";

/**
 * Entrega de mensajes salientes sin sesión de usuario (la usan los mensajes manuales,
 * las automatizaciones y las campañas). Quien llama es responsable de haber verificado
 * que la conversación/lead pertenece al workspace.
 */

export type DeliverResult = { ok: true; conversationId: string } | { ok: false; error: string; conversationId?: string };
export type LeadChannel = "whatsapp" | "email";

/** Busca la conversación del lead en ese canal o la crea (WhatsApp por QR si está conectado; si no, WhatsApp oficial). */
export async function ensureLeadConversation(
  workspaceId: string,
  leadId: string,
  channel: LeadChannel
): Promise<{ conversationId: string } | { error: string }> {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, workspaceId }, select: { phone: true, whatsapp: true, email: true } });
  if (!lead) return { error: "Contacto no encontrado." };

  if (channel === "whatsapp") {
    const existing = await prisma.conversation.findFirst({
      where: { workspaceId, leadId, channel: { in: ["WHATSAPP_PERSONAL", "WHATSAPP"] } },
      orderBy: { lastMessageAt: { sort: "desc", nulls: "last" } },
      select: { id: true },
    });
    if (existing) return { conversationId: existing.id };
    const digits = (lead.whatsapp || lead.phone || "").replace(/\D/g, "");
    if (digits.length < 8) return { error: "Este contacto no tiene un número de WhatsApp válido." };
    const evo = await prisma.integration.findFirst({ where: { workspaceId, type: "WHATSAPP_EVOLUTION", isActive: true }, select: { id: true } });
    const cloud = evo ? null : await getWorkspaceWhatsAppCloudConfig(workspaceId);
    if (!evo && !cloud) return { error: "WhatsApp no está conectado. Conéctalo en Integraciones." };
    const created = await prisma.conversation.create({
      data: evo
        ? { workspaceId, leadId, channel: "WHATSAPP_PERSONAL", externalId: `${digits}@s.whatsapp.net`, status: "OPEN", isAiHandled: false }
        : { workspaceId, leadId, channel: "WHATSAPP", externalId: digits, status: "OPEN", isAiHandled: false },
      select: { id: true },
    });
    return { conversationId: created.id };
  }

  if (!lead.email) return { error: "Este contacto no tiene email." };
  const existing = await prisma.conversation.findFirst({ where: { workspaceId, leadId, channel: "EMAIL" }, select: { id: true } });
  if (existing) return { conversationId: existing.id };
  const created = await prisma.conversation.create({
    data: { workspaceId, leadId, channel: "EMAIL", externalId: lead.email, status: "OPEN", isAiHandled: false },
    select: { id: true },
  });
  return { conversationId: created.id };
}

/**
 * Guarda el mensaje y lo envía por el canal de la conversación. Si no sale, queda como FAILED
 * y se devuelve el motivo: nunca se registra como enviado algo que no salió.
 * `sleepOn` pausa al bot según la preferencia del agente principal ("manual" o "workflow").
 */
export async function deliverOnConversation(params: {
  workspaceId: string;
  conversationId: string;
  text: string;
  subject?: string;
  sleepOn?: "manual" | "workflow" | null;
  activityPrefix?: string;
}): Promise<DeliverResult> {
  const { workspaceId, conversationId, sleepOn = null, activityPrefix } = params;
  const text = params.text.trim();
  if (!text) return { ok: false, error: "El mensaje está vacío.", conversationId };

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    select: {
      leadId: true, externalId: true, channel: true, isAiHandled: true,
      lead: { select: { email: true, phone: true, whatsapp: true } },
      workspace: { select: { name: true } },
    },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada.", conversationId };
  if (await isLeadDnd(conversation.leadId, conversation.channel)) {
    return { ok: false, error: "Este contacto tiene \"No molestar\" activo para este canal.", conversationId };
  }

  let shouldSleep = false;
  if (conversation.isAiHandled && sleepOn) {
    const agent = await prisma.aIAgent.findFirst({
      where: { workspaceId, isPrimary: true },
      select: { sleepOnManualMessage: true, sleepOnWorkflowMessage: true },
    });
    shouldSleep = Boolean(sleepOn === "manual" ? agent?.sleepOnManualMessage : agent?.sleepOnWorkflowMessage);
  }

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: { conversationId, direction: "OUTBOUND", channel: conversation.channel, content: text, isRead: true },
    });
    await tx.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date(), ...(shouldSleep ? { isAiHandled: false } : {}) },
    });
    return created;
  });

  let error: string | null = null;
  if ((conversation.channel === "WHATSAPP_PERSONAL" || conversation.channel === "WHATSAPP") && !conversation.externalId) {
    // Conversación creada sin número (importada o a mano): se usa el WhatsApp/teléfono del contacto y se guarda.
    const digits = (conversation.lead?.whatsapp || conversation.lead?.phone || "").replace(/\D/g, "");
    if (digits.length >= 8) {
      conversation.externalId = conversation.channel === "WHATSAPP_PERSONAL" ? `${digits}@s.whatsapp.net` : digits;
      await prisma.conversation.update({ where: { id: conversationId }, data: { externalId: conversation.externalId } });
    }
  }
  if (conversation.channel === "WHATSAPP_PERSONAL" || conversation.channel === "WHATSAPP") {
    if (!conversation.externalId) {
      error = "Este contacto no tiene un número de WhatsApp válido.";
    } else {
      const sent = await sendOutboundWhatsApp({
        workspaceId,
        channel: conversation.channel,
        externalId: conversation.externalId,
        text,
        simulateTyping: false,
      });
      if (sent.externalId) await prisma.message.update({ where: { id: message.id }, data: { externalId: sent.externalId } });
      else error = sent.error ?? "No se pudo enviar por WhatsApp.";
    }
  } else if (conversation.channel === "EMAIL") {
    const resendConfig = await getWorkspaceResendConfig(workspaceId);
    if (!conversation.lead?.email) error = "Este contacto no tiene email.";
    else if (!resendConfig) error = "El email no está configurado. Agrega la API key de Resend en Integraciones.";
    else {
      await sendEmail({
        apiKey: resendConfig.apiKey,
        from: resendConfig.fromEmail,
        to: conversation.lead.email,
        subject: params.subject?.trim() || `Mensaje de ${conversation.workspace?.name ?? "tu inmobiliaria"}`,
        html: text.replace(/\n/g, "<br>"),
      }).catch((err) => {
        console.error("Fallo enviando email por Resend:", err);
        error = "Resend rechazó el email. Revisa la configuración en Integraciones.";
      });
    }
  } else if (conversation.channel !== "INTERNO") {
    error = "Todavía no se pueden enviar mensajes por este canal desde Brokealty.";
  }

  if (error) {
    await prisma.message.update({ where: { id: message.id }, data: { status: "FAILED" } });
    return { ok: false, error, conversationId };
  }
  if (conversation.leadId) {
    const via = conversation.channel === "EMAIL" ? "email" : conversation.channel === "INTERNO" ? "nota interna" : "WhatsApp";
    await prisma.activity.create({
      data: {
        workspaceId,
        leadId: conversation.leadId,
        type: "MESSAGE_SENT",
        description: `${activityPrefix ? activityPrefix + " — " : ""}Por ${via}: ${text.length > 200 ? text.slice(0, 200) + "…" : text}`,
      },
    });
  }
  return { ok: true, conversationId };
}

/** Atajo: asegura la conversación del lead en el canal y entrega el mensaje. */
export async function deliverToLead(params: {
  workspaceId: string;
  leadId: string;
  channel: LeadChannel;
  text: string;
  subject?: string;
  sleepOn?: "manual" | "workflow" | null;
  activityPrefix?: string;
}): Promise<DeliverResult> {
  const conv = await ensureLeadConversation(params.workspaceId, params.leadId, params.channel);
  if ("error" in conv) return { ok: false, error: conv.error };
  return deliverOnConversation({ ...params, conversationId: conv.conversationId });
}
