"use server";

import { requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";

export type QuickReplyItem = { id: string; title: string; content: string };

/** Respuestas rápidas del workspace. Si todavía no hay ninguna, se crean unas de ejemplo para arrancar. */
export async function listQuickReplies(): Promise<QuickReplyItem[]> {
  const ctx = await requireCtx();
  const workspaceId = ctx.workspace.id;
  let rows = await prisma.quickReply.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: { id: true, title: true, content: true } });
  if (rows.length === 0) {
    await prisma.quickReply.createMany({
      data: [
        { workspaceId, title: "Saludo", content: "¡Hola {nombre}! Gracias por escribirnos. ¿En qué te puedo ayudar?" },
        { workspaceId, title: "Agendar visita", content: "{nombre}, ¿qué día y hora te queda bien para visitar la propiedad? Tengo disponibilidad esta semana." },
        { workspaceId, title: "Pedir presupuesto", content: "Para mostrarte las mejores opciones, ¿qué presupuesto tienes en mente y en qué zona te gustaría?" },
        { workspaceId, title: "Seguimiento", content: "Hola {nombre}, te escribo para dar seguimiento. ¿Pudiste revisar la información que te envié?" },
      ],
    });
    rows = await prisma.quickReply.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: { id: true, title: true, content: true } });
  }
  return rows;
}

export async function createQuickReply(title: string, content: string): Promise<{ ok: true; item: QuickReplyItem } | { ok: false; error: string }> {
  const ctx = await requireCtx();
  const t = typeof title === "string" ? title.trim().slice(0, 60) : "";
  const c = typeof content === "string" ? content.trim().slice(0, 2000) : "";
  if (!t || !c) return { ok: false, error: "Escribe un nombre y el texto de la respuesta." };
  const item = await prisma.quickReply.create({ data: { workspaceId: ctx.workspace.id, title: t, content: c }, select: { id: true, title: true, content: true } });
  return { ok: true, item };
}

export async function deleteQuickReply(id: string): Promise<{ ok: boolean }> {
  const ctx = await requireCtx();
  if (typeof id !== "string") return { ok: false };
  const { count } = await prisma.quickReply.deleteMany({ where: { id, workspaceId: ctx.workspace.id } });
  return { ok: count > 0 };
}
