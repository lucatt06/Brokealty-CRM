"use server";

import { assertOwns, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { markInboundMessagesRead, sendOutboundWhatsApp, sendOutboundWhatsAppMedia } from "@/lib/messaging/send-outbound";
import { publicFileUrl } from "@/lib/storage/blob";
import { cancelScheduledTask } from "@/lib/jobs/scheduled-tasks";
import { getWorkspaceResendConfig } from "@/lib/integrations/resend-config";
import { sendEmail } from "@/lib/resend/client";

export type Channel = "WHATSAPP" | "WHATSAPP_PERSONAL" | "FACEBOOK" | "INSTAGRAM" | "SMS" | "EMAIL" | "LLAMADA" | "INTERNO";

export type SendResult = { ok: true } | { ok: false; error: string };

/**
 * Envía un mensaje. Si el canal no puede entregarlo (WhatsApp sin conectar, email sin configurar, canal sin integración)
 * el mensaje queda guardado como FAILED y se devuelve el motivo: nunca se muestra como enviado algo que no salió.
 */
export async function sendMessage(conversationId: string, _channel: Channel, content: string): Promise<SendResult> {
  const ctx = await requireCtx();
  await assertOwns("conversation", conversationId, ctx.workspace.id);
  const trimmed = content.trim();
  if (!trimmed) return { ok: false, error: "El mensaje está vacío." };

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      workspaceId: true, leadId: true, externalId: true, channel: true, isAiHandled: true,
      lead: { select: { email: true, firstName: true } },
      workspace: { select: { name: true } },
    },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada." };
  // El canal real es el de la conversación (lo que diga el cliente no cambia por dónde sale el mensaje).
  const channel = conversation.channel as Channel;

  // Si el agente principal tiene "dormir al enviar mensaje manual" activo, un mensaje
  // escrito a mano por el inmobiliaria pausa al bot en esta conversación (mismo mecanismo
  // que Stop Bot / Human Handover: isAiHandled = false).
  const shouldSleep = conversation.isAiHandled
    ? Boolean(
        (
          await prisma.aIAgent.findFirst({
            where: { workspaceId: conversation.workspaceId, isPrimary: true },
            select: { sleepOnManualMessage: true },
          })
        )?.sleepOnManualMessage
      )
    : false;

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: { conversationId, direction: "OUTBOUND", channel, content: trimmed, isRead: true },
    });
    await tx.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date(), ...(shouldSleep ? { isAiHandled: false } : {}) },
    });
    if (conversation.leadId) {
      await tx.activity.create({
        data: { workspaceId: conversation.workspaceId, leadId: conversation.leadId, type: "MESSAGE_SENT", description: "Mensaje enviado" },
      });
    }
    return created;
  });

  let error: string | null = null;
  if (conversation.channel === "WHATSAPP_PERSONAL" || conversation.channel === "WHATSAPP") {
    if (!conversation.externalId) {
      error = "Esta conversación no tiene un número de WhatsApp vinculado.";
    } else {
      const sent = await sendOutboundWhatsApp({
        workspaceId: conversation.workspaceId,
        channel: conversation.channel,
        externalId: conversation.externalId,
        text: trimmed,
        simulateTyping: false,
      });
      if (sent.externalId) await prisma.message.update({ where: { id: message.id }, data: { externalId: sent.externalId } });
      else error = sent.error ?? "No se pudo enviar por WhatsApp.";
    }
  } else if (conversation.channel === "EMAIL") {
    const resendConfig = await getWorkspaceResendConfig(conversation.workspaceId);
    if (!conversation.lead?.email) error = "Este contacto no tiene email.";
    else if (!resendConfig) error = "El email no está configurado. Agrega la API key de Resend en Integraciones.";
    else {
      await sendEmail({
        apiKey: resendConfig.apiKey,
        from: resendConfig.fromEmail,
        to: conversation.lead.email,
        subject: `Mensaje de ${conversation.workspace?.name ?? "tu inmobiliaria"}`,
        html: trimmed.replace(/\n/g, "<br>"),
      }).catch((err) => {
        console.error("Fallo enviando email manual por Resend:", err);
        error = "Resend rechazó el email. Revisa la configuración en Integraciones.";
      });
    }
  } else if (conversation.channel !== "INTERNO") {
    error = "Todavía no se pueden enviar mensajes por este canal desde Brokealty.";
  }

  if (error) await prisma.message.update({ where: { id: message.id }, data: { status: "FAILED" } });
  revalidatePath("/conversaciones");
  return error ? { ok: false, error: `No se envió: ${error}` } : { ok: true };
}

export async function setConversationAiHandled(conversationId: string, isAiHandled: boolean) {
  const ctx = await requireCtx();
  await assertOwns("conversation", conversationId, ctx.workspace.id);
  await prisma.conversation.update({ where: { id: conversationId }, data: { isAiHandled } });
  // El toggle manual es la señal más fuerte — cancela cualquier reactivación automática
  // pendiente (Stop Bot / Human Handover) para que no le pise la decisión del inmobiliaria.
  await cancelScheduledTask(`reactivate:${conversationId}`);
  revalidatePath("/conversaciones");
}

export async function markConversationRead(conversationId: string) {
  const ctx = await requireCtx();
  await assertOwns("conversation", conversationId, ctx.workspace.id);

  // Los mensajes entrantes que aún no se leían: además de marcarlos en el CRM, se avisa a WhatsApp
  // para que el cliente vea los checks azules cuando el equipo abre la conversación.
  const unread = await prisma.message.findMany({
    where: { conversationId, direction: "INBOUND", isRead: false },
    orderBy: { sentAt: "asc" },
    take: 50,
    select: { externalId: true },
  });
  await prisma.message.updateMany({
    where: {
      conversationId,
      direction: "INBOUND",
      isRead: false,
    },
    data: { isRead: true },
  });

  const externalIds = unread.map((m) => m.externalId).filter((id): id is string => !!id);
  if (externalIds.length) {
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { workspaceId: true, channel: true, externalId: true } });
    if (conversation?.externalId && (conversation.channel === "WHATSAPP_PERSONAL" || conversation.channel === "WHATSAPP")) {
      await markInboundMessagesRead({ workspaceId: conversation.workspaceId, channel: conversation.channel, remoteId: conversation.externalId, externalIds })
        .catch((err) => console.error("No se pudo enviar el acuse de lectura a WhatsApp:", err instanceof Error ? err.message : err));
    }
  }
  revalidatePath("/conversaciones");
  revalidatePath("/");
}

/** Guarda un archivo saliente (nota de voz, foto, PDF) y lo envía por el canal de la conversación. */
async function sendMediaToConversation(conversationId: string, media: {
  content: string; mediaUrl: string; mediaType: "audio" | "image" | "document"; activity: string; fileName?: string; mimetype?: string; caption?: string;
}): Promise<SendResult> {
  const ctx = await requireCtx();
  await assertOwns("conversation", conversationId, ctx.workspace.id);
  if (typeof media.mediaUrl !== "string" || !media.mediaUrl.startsWith("/api/files/") && !/^https?:\/\/[^/]+\/api\/files\//.test(media.mediaUrl)) {
    return { ok: false, error: "Archivo no válido." };
  }
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { workspaceId: true, leadId: true, channel: true, externalId: true },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada." };

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: { conversationId, direction: "OUTBOUND", channel: conversation.channel, content: media.content, mediaUrl: media.mediaUrl, mediaType: media.mediaType, isRead: true, senderId: ctx.user.id },
    });
    await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date() } });
    if (conversation.leadId) {
      await tx.activity.create({ data: { workspaceId: conversation.workspaceId, leadId: conversation.leadId, type: "MESSAGE_SENT", description: media.activity } });
    }
    return created;
  });

  let error: string | null = null;
  if (conversation.channel === "WHATSAPP_PERSONAL" || conversation.channel === "WHATSAPP") {
    if (!conversation.externalId) error = "Esta conversación no tiene un número de WhatsApp vinculado.";
    else {
      // WhatsApp descarga el archivo desde nuestra URL pública.
      const sent = await sendOutboundWhatsAppMedia({
        workspaceId: conversation.workspaceId, channel: conversation.channel, externalId: conversation.externalId,
        mediaUrl: media.mediaUrl.startsWith("/") ? publicFileUrl(media.mediaUrl.replace(/^\/api\/files\//, "")) : media.mediaUrl,
        kind: media.mediaType, fileName: media.fileName, mimetype: media.mimetype, caption: media.caption,
      });
      if (sent.externalId) await prisma.message.update({ where: { id: message.id }, data: { externalId: sent.externalId } });
      else error = sent.error ?? "No se pudo enviar por WhatsApp.";
    }
  } else if (conversation.channel !== "INTERNO") {
    error = "Por este canal todavía no se pueden enviar archivos desde Brokealty.";
  }
  if (error) await prisma.message.update({ where: { id: message.id }, data: { status: "FAILED" } });
  revalidatePath("/conversaciones");
  return error ? { ok: false, error: `No se envió: ${error}` } : { ok: true };
}

export async function sendVoiceNote(conversationId: string, _channel: Channel, mediaUrl: string): Promise<SendResult> {
  return sendMediaToConversation(conversationId, { content: "🎤 Nota de voz", mediaUrl, mediaType: "audio", activity: "Nota de voz enviada" });
}

/** Foto o PDF adjuntado desde el compositor. */
export async function sendAttachment(conversationId: string, mediaUrl: string, mimetype: string, fileName: string, caption?: string): Promise<SendResult> {
  const isImage = typeof mimetype === "string" && mimetype.startsWith("image/");
  const name = String(fileName ?? "archivo").slice(0, 120);
  const text = typeof caption === "string" ? caption.trim().slice(0, 1000) : "";
  return sendMediaToConversation(conversationId, {
    content: text || (isImage ? "📷 Imagen" : `📄 ${name}`),
    mediaUrl, mediaType: isImage ? "image" : "document",
    activity: isImage ? "Imagen enviada" : `Documento enviado: ${name}`,
    fileName: name, mimetype: isImage ? mimetype : "application/pdf", caption: text || undefined,
  });
}

/**
 * Elimina conversaciones completas (con todos sus mensajes). El contacto NO se borra; si el cliente vuelve a escribir,
 * se abre una conversación nueva. Deja constancia en la actividad del contacto. Devuelve `{ ok, error }` (en producción
 * Next oculta el texto de los errores lanzados).
 */
export async function deleteConversations(ids: string[]): Promise<{ ok: true; deleted: number } | { ok: false; error: string }> {
  const ctx = await requireCtx();
  const list = Array.isArray(ids) ? [...new Set(ids.filter((i): i is string => typeof i === "string" && i.length > 0))] : [];
  if (list.length === 0) return { ok: false, error: "No hay conversaciones seleccionadas." };
  if (list.length > 100) return { ok: false, error: "Máximo 100 conversaciones a la vez." };
  try {
    await assertOwns("conversation", list, ctx.workspace.id);
  } catch {
    return { ok: false, error: "No se encontró alguna de las conversaciones." };
  }

  const convos = await prisma.conversation.findMany({
    where: { id: { in: list }, workspaceId: ctx.workspace.id },
    select: { id: true, leadId: true, channel: true, _count: { select: { messages: true } } },
  });
  await prisma.$transaction([
    ...convos.filter((c) => c.leadId).map((c) =>
      prisma.activity.create({
        data: {
          workspaceId: ctx.workspace.id, leadId: c.leadId, userId: ctx.user.id, type: "NOTE_ADDED",
          description: `Conversación de ${c.channel} eliminada por ${ctx.user.name} (${c._count.messages} mensajes)`,
        },
      })
    ),
    prisma.conversation.deleteMany({ where: { id: { in: convos.map((c) => c.id) }, workspaceId: ctx.workspace.id } }),
  ]);
  revalidatePath("/conversaciones");
  return { ok: true, deleted: convos.length };
}
