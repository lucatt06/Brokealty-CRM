"use server";

import { requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";

export type NotificationItem = { id: string; title: string; body: string; link: string | null; isRead: boolean; createdAt: string };

/** Notificaciones del usuario en la inmobiliaria activa (las 30 más recientes) y cuántas no ha leído. */
export async function listNotifications(): Promise<{ items: NotificationItem[]; unread: number }> {
  const ctx = await requireCtx();
  const where = { workspaceId: ctx.workspace.id, userId: ctx.user.id };
  const [rows, unread] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, title: true, body: true, link: true, isRead: true, createdAt: true } }),
    prisma.notification.count({ where: { ...where, isRead: false } }),
  ]);
  return { items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), unread };
}

/** Marca como leídas: las indicadas, o todas si no se pasa ninguna. */
export async function markNotificationsRead(ids?: string[]): Promise<{ ok: true }> {
  const ctx = await requireCtx();
  const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string").slice(0, 100) : null;
  await prisma.notification.updateMany({
    where: { workspaceId: ctx.workspace.id, userId: ctx.user.id, isRead: false, ...(list ? { id: { in: list } } : {}) },
    data: { isRead: true },
  });
  return { ok: true };
}
