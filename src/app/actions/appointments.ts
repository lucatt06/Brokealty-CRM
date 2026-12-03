"use server";

import { assertMember, assertOwns, assertWorkspace, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { fireAutomationTrigger } from "@/lib/jobs/run-automations";
import { syncAppointmentToGoogle, deleteAppointmentFromGoogle } from "@/lib/google-calendar/sync";
import { parseWorkspaceDate } from "@/lib/dates";

type ApptType = "VISITA_PROPIEDAD" | "LLAMADA" | "VIDEO_LLAMADA" | "FIRMA_CONTRATO" | "ENTREGA_LLAVES" | "SEGUIMIENTO";
type ApptStatus = "AGENDADA" | "CONFIRMADA" | "COMPLETADA" | "CANCELADA" | "NO_SHOW";

export async function createAppointmentCalendar(data: {
  workspaceId: string;
  title: string;
  type: ApptType;
  startAt: string;
  endAt: string;
  leadId?: string | null;
  notes?: string | null;
  location?: string | null;
  meetingUrl?: string | null;
  assignedTo?: string | null;
  status?: "AGENDADA" | "CONFIRMADA";
}) {
  const ctx = await requireCtx();
  assertWorkspace(ctx, data.workspaceId);
  await assertOwns("lead", data.leadId, ctx.workspace.id);
  await assertMember(data.assignedTo, ctx.workspace.id);
  const appointment = await prisma.appointment.create({
    data: {
      workspaceId: data.workspaceId,
      title: data.title,
      type: data.type,
      startAt: await parseWorkspaceDate(data.startAt, ctx.workspace.id),
      endAt: await parseWorkspaceDate(data.endAt, ctx.workspace.id),
      leadId: data.leadId || null,
      notes: data.notes || null,
      location: data.location || null,
      meetingUrl: data.meetingUrl || null,
      assignedTo: data.assignedTo || null,
      status: data.status === "CONFIRMADA" ? "CONFIRMADA" : "AGENDADA",
    },
  });
  if (data.leadId) {
    await fireAutomationTrigger(data.workspaceId, "APPOINTMENT_CREATED", { leadId: data.leadId });
  }
  await syncAppointmentToGoogle(appointment.id);
  revalidatePath("/calendarios");
  revalidatePath("/conversaciones");
}

export async function updateAppointmentCalendar(id: string, data: {
  title?: string;
  type?: ApptType;
  startAt?: string;
  endAt?: string;
  notes?: string | null;
  location?: string | null;
  meetingUrl?: string | null;
  leadId?: string | null;
  assignedTo?: string | null;
}) {
  const ctx = await requireCtx();
  await assertOwns("appointment", id, ctx.workspace.id);
  await assertOwns("lead", data.leadId, ctx.workspace.id);
  await assertMember(data.assignedTo, ctx.workspace.id);
  await prisma.appointment.update({
    where: { id },
    data: {
      ...(data.title && { title: data.title }),
      ...(data.type && { type: data.type }),
      ...(data.startAt && { startAt: await parseWorkspaceDate(data.startAt, ctx.workspace.id) }),
      ...(data.endAt && { endAt: await parseWorkspaceDate(data.endAt, ctx.workspace.id) }),
      ...(data.notes !== undefined && { notes: data.notes }),
      ...(data.location !== undefined && { location: data.location }),
      ...(data.meetingUrl !== undefined && { meetingUrl: data.meetingUrl }),
      ...(data.leadId !== undefined && { leadId: data.leadId }),
      ...(data.assignedTo !== undefined && { assignedTo: data.assignedTo }),
    },
  });
  await syncAppointmentToGoogle(id);
  revalidatePath("/calendarios");
  revalidatePath("/conversaciones");
}

export async function updateApptStatus(id: string, status: ApptStatus) {
  const ctx = await requireCtx();
  await assertOwns("appointment", id, ctx.workspace.id);
  await prisma.appointment.update({ where: { id }, data: { status } });
  if (status === "CANCELADA") await deleteAppointmentFromGoogle(id);
  revalidatePath("/calendarios");
  revalidatePath("/conversaciones");
}

export async function deleteAppointment(id: string) {
  const ctx = await requireCtx();
  await assertOwns("appointment", id, ctx.workspace.id);
  await deleteAppointmentFromGoogle(id);
  await prisma.appointment.delete({ where: { id } });
  revalidatePath("/calendarios");
  revalidatePath("/conversaciones");
}
