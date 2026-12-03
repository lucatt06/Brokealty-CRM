"use server";

import { assertMember, assertOwns, assertWorkspace, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { parseWorkspaceDate } from "@/lib/dates";
import { sanitizeRichText } from "@/lib/sanitize-html";
import { advance, parseRecurrence } from "@/lib/tasks/recurrence";
import { Prisma } from "@prisma/client";

type TaskStatus = "PENDIENTE" | "EN_PROGRESO" | "COMPLETADA" | "CANCELADA";
type Priority = "BAJA" | "MEDIA" | "ALTA" | "URGENTE";

export async function createTask(data: {
  workspaceId: string;
  title: string;
  description?: string | null;
  dueAt?: string | null;
  assignedTo?: string | null;
  leadId?: string | null;
  priority?: Priority;
  status?: TaskStatus;
  recurrence?: unknown;
}) {
  const ctx = await requireCtx();
  assertWorkspace(ctx, data.workspaceId);
  await assertOwns("lead", data.leadId, ctx.workspace.id);
  await assertMember(data.assignedTo, ctx.workspace.id);
  await prisma.task.create({
    data: {
      workspaceId: data.workspaceId,
      title: data.title,
      description: sanitizeRichText(data.description),
      dueAt: data.dueAt ? await parseWorkspaceDate(data.dueAt, ctx.workspace.id) : null,
      assignedTo: data.assignedTo || null,
      leadId: data.leadId || null,
      priority: data.priority ?? "MEDIA",
      status: data.status ?? "PENDIENTE",
      completedAt: data.status === "COMPLETADA" ? new Date() : null,
      recurrence: parseRecurrence(data.recurrence) ?? Prisma.DbNull,
    },
  });
  revalidatePath("/tareas");
}

/** Si la tarea es recurrente, crea la siguiente de la serie (la recurrencia pasa a la nueva). */
async function spawnNextOccurrence(taskId: string) {
  const t = await prisma.task.findUnique({ where: { id: taskId } });
  const rule = parseRecurrence(t?.recurrence);
  if (!t || !rule) return;
  const next = advance(t.dueAt ?? new Date(), rule);
  await prisma.task.update({ where: { id: taskId }, data: { recurrence: Prisma.DbNull } });
  if (!next) return;
  await prisma.task.create({
    data: {
      workspaceId: t.workspaceId, leadId: t.leadId, assignedTo: t.assignedTo, title: t.title,
      description: t.description, priority: t.priority, status: "PENDIENTE",
      dueAt: next.dueAt, recurrence: next.recurrence,
    },
  });
}

export async function updateTask(id: string, data: {
  title?: string;
  description?: string | null;
  dueAt?: string | null;
  assignedTo?: string | null;
  leadId?: string | null;
  priority?: Priority;
  status?: TaskStatus;
  completedAt?: string | null;
  recurrence?: unknown;
}) {
  const ctx = await requireCtx();
  await assertOwns("task", id, ctx.workspace.id);
  const before = await prisma.task.findUnique({ where: { id }, select: { status: true } });
  await assertOwns("lead", data.leadId, ctx.workspace.id);
  await assertMember(data.assignedTo, ctx.workspace.id);
  await prisma.task.update({
    where: { id },
    data: {
      ...(data.title !== undefined && { title: data.title }),
      ...(data.description !== undefined && { description: sanitizeRichText(data.description) }),
      ...(data.dueAt !== undefined && { dueAt: data.dueAt ? await parseWorkspaceDate(data.dueAt, ctx.workspace.id) : null }),
      ...(data.assignedTo !== undefined && { assignedTo: data.assignedTo }),
      ...(data.leadId !== undefined && { leadId: data.leadId }),
      ...(data.priority !== undefined && { priority: data.priority }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.completedAt !== undefined && { completedAt: data.completedAt ? new Date(data.completedAt) : null }),
      ...(data.status !== undefined && data.completedAt === undefined && { completedAt: data.status === "COMPLETADA" ? new Date() : null }),
      ...(data.recurrence !== undefined && { recurrence: parseRecurrence(data.recurrence) ?? Prisma.DbNull }),
    },
  });
  if (data.status === "COMPLETADA" && before?.status !== "COMPLETADA") await spawnNextOccurrence(id);
  revalidatePath("/tareas");
}

export async function toggleTaskStatus(id: string, currentStatus: TaskStatus) {
  const ctx = await requireCtx();
  await assertOwns("task", id, ctx.workspace.id);
  const next = currentStatus === "COMPLETADA" ? "PENDIENTE" : "COMPLETADA";
  await prisma.task.update({
    where: { id },
    data: {
      status: next,
      completedAt: next === "COMPLETADA" ? new Date() : null,
    },
  });
  if (next === "COMPLETADA") await spawnNextOccurrence(id);
  revalidatePath("/tareas");
}

export async function deleteTask(id: string) {
  const ctx = await requireCtx();
  await assertOwns("task", id, ctx.workspace.id);
  await prisma.task.delete({ where: { id } });
  revalidatePath("/tareas");
}

/** Acciones masivas de la lista de tareas. */
export async function bulkTasks(ids: string[], action: "COMPLETAR" | "ELIMINAR") {
  const ctx = await requireCtx();
  const owned = await prisma.task.findMany({ where: { id: { in: ids.slice(0, 500) }, workspaceId: ctx.workspace.id }, select: { id: true, status: true } });
  if (action === "ELIMINAR") {
    await prisma.task.deleteMany({ where: { id: { in: owned.map((t) => t.id) }, workspaceId: ctx.workspace.id } });
  } else {
    const pending = owned.filter((t) => t.status !== "COMPLETADA");
    await prisma.task.updateMany({ where: { id: { in: pending.map((t) => t.id) }, workspaceId: ctx.workspace.id }, data: { status: "COMPLETADA", completedAt: new Date() } });
    for (const t of pending) await spawnNextOccurrence(t.id);
  }
  revalidatePath("/tareas");
  return owned.length;
}
