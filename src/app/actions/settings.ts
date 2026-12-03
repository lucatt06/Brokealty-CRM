"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { sendInviteEmail } from "@/lib/auth/tokens";
import bcrypt from "bcryptjs";
import { AuthError, assertOwns, assertWorkspace, requireAdminCtx, requireCtx } from "@/lib/auth/guards";

/** Los tipos de TS no se validan en runtime: solo estos roles se pueden asignar desde la UI. */
const ASSIGNABLE_ROLES = ["ADMIN", "AGENTE"] as const;
type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];
function assertAssignableRole(role: string): asserts role is AssignableRole {
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(role)) throw new AuthError("Rol no válido.");
}

// ── Workspace (General) ─────────────────────────────────────────

async function updateWorkspaceGeneral__impl(workspaceId: string, data: {
  name: string; logoUrl: string | null; currency: string; timezone: string;
  whatsappNumber: string | null; facebookPageId: string | null; instagramHandle: string | null;
}) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  if (!data.name.trim()) throw new UserError("El nombre del negocio es obligatorio.");
  if (!["DOP", "USD"].includes(data.currency)) throw new UserError("Moneda no válida.");
  if (data.logoUrl && !/^https?:\/\//i.test(data.logoUrl)) throw new UserError("La URL del logo debe empezar por https://");
  // Lista blanca explícita: nunca pasar `data` completo (plan, isActive, etc. no se editan aquí).
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: {
      name: data.name.trim(),
      logoUrl: data.logoUrl,
      currency: data.currency,
      timezone: data.timezone,
      whatsappNumber: data.whatsappNumber,
      facebookPageId: data.facebookPageId,
      instagramHandle: data.instagramHandle,
    },
  });
  revalidatePath("/configuracion");
  revalidatePath("/", "layout");
}

// ── Mi Perfil ────────────────────────────────────────────────────

async function updateMyProfile__impl(userId: string, data: { name: string; phone: string | null; avatarUrl: string | null }) {
  const ctx = await requireCtx();
  if (ctx.user.id !== userId) throw new AuthError("Solo puedes editar tu propio perfil.");
  if (!data.name.trim()) throw new UserError("El nombre es obligatorio.");
  if (data.avatarUrl && !/^https?:\/\//i.test(data.avatarUrl)) throw new UserError("La URL de la foto debe empezar por https://");
  await prisma.user.update({ where: { id: userId }, data: { name: data.name.trim(), phone: data.phone, avatarUrl: data.avatarUrl } });
  revalidatePath("/configuracion");
  revalidatePath("/", "layout");
}

const MIN_PASSWORD_LENGTH = 8;

async function changeMyPassword__impl(currentPassword: string, newPassword: string) {
  const ctx = await requireCtx();
  const user = await prisma.user.findUnique({ where: { id: ctx.user.id }, select: { passwordHash: true } });
  if (!user?.passwordHash || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new UserError("La contraseña actual no es correcta.");
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) throw new UserError(`La nueva contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`);
  if (newPassword === currentPassword) throw new UserError("La nueva contraseña debe ser distinta de la actual.");
  await prisma.user.update({ where: { id: ctx.user.id }, data: { passwordHash: await bcrypt.hash(newPassword, 12) } });
}

// ── Equipo ───────────────────────────────────────────────────────

export async function listTeamMembers(workspaceId: string) {
  const ctx = await requireCtx();
  assertWorkspace(ctx, workspaceId);
  const rows = await prisma.workspaceUser.findMany({
    where: { workspaceId },
    include: { user: { select: { id: true, name: true, email: true, avatarUrl: true, phone: true, passwordHash: true } } },
    orderBy: { joinedAt: "asc" },
  });
  // Nunca mandar el hash al cliente: solo si la invitación sigue pendiente (aún no creó contraseña).
  return rows.map(({ user: { passwordHash, ...user }, ...r }) => ({
    ...r, user, invitePending: !passwordHash, joinedAt: r.joinedAt.toISOString(),
  }));
}

async function inviteTeamMember__impl(workspaceId: string, email: string, name: string, role: "ADMIN" | "AGENTE") {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  assertAssignableRole(role);

  const trimmedEmail = email.trim().toLowerCase();
  if (!trimmedEmail) throw new UserError("El correo es obligatorio.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) throw new UserError("Ese correo no es válido.");

  const existing = await prisma.user.findUnique({ where: { email: trimmedEmail } });
  if (existing) {
    const alreadyMember = await prisma.workspaceUser.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: existing.id } },
    });
    if (alreadyMember) throw new UserError("Este usuario ya es parte del equipo.");
    // Un Administrador/Agente solo opera en una inmobiliaria (no tiene selector de workspace).
    throw new UserError("Ese correo ya pertenece a otra inmobiliaria. Usa otro correo para esta persona.");
  }

  const invitedName = name.trim() || trimmedEmail;
  const created = await prisma.user.create({
    data: {
      email: trimmedEmail,
      name: invitedName,
      workspaces: { create: { workspaceId, role } },
    },
  });
  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
  const invite = await sendInviteEmail(created.id, trimmedEmail, invitedName, workspace?.name ?? "tu equipo");
  revalidatePath("/configuracion");
  return invite;
}

/** Genera un enlace nuevo (invalida el anterior al expirar) y lo reenvía si hay correo configurado. */
async function resendInvite__impl(workspaceUserId: string) {
  const ctx = await requireAdminCtx();
  const member = await loadManageableMember(ctx, workspaceUserId);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: member.userId }, select: { id: true, email: true, name: true, passwordHash: true } });
  if (user.passwordHash) throw new UserError("Esta persona ya creó su contraseña; puede usar \"¿Olvidaste tu contraseña?\" si la perdió.");
  return sendInviteEmail(user.id, user.email, user.name, ctx.workspace.name);
}

/** El Super Admin no se gestiona desde la UI del equipo, ni se puede tocar la propia membresía. */
async function loadManageableMember(ctx: Awaited<ReturnType<typeof requireAdminCtx>>, workspaceUserId: string) {
  await assertOwns("workspaceUser", workspaceUserId, ctx.workspace.id);
  const member = await prisma.workspaceUser.findUniqueOrThrow({ where: { id: workspaceUserId }, select: { id: true, role: true, userId: true } });
  if (member.role === "SUPER_ADMIN") throw new AuthError("No se puede modificar a un Super Admin.");
  if (member.userId === ctx.user.id) throw new AuthError("No puedes cambiar tu propio acceso.");
  return member;
}

async function updateMemberRole__impl(workspaceUserId: string, role: "ADMIN" | "AGENTE") {
  const ctx = await requireAdminCtx();
  assertAssignableRole(role);
  await loadManageableMember(ctx, workspaceUserId);
  await prisma.workspaceUser.update({ where: { id: workspaceUserId }, data: { role } });
  revalidatePath("/configuracion");
}

async function toggleMemberActive__impl(workspaceUserId: string, isActive: boolean) {
  const ctx = await requireAdminCtx();
  await loadManageableMember(ctx, workspaceUserId);
  await prisma.workspaceUser.update({ where: { id: workspaceUserId }, data: { isActive: !!isActive } });
  revalidatePath("/configuracion");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function updateWorkspaceGeneral(...args: Parameters<typeof updateWorkspaceGeneral__impl>) { return safeAction(() => updateWorkspaceGeneral__impl(...args)); }
export async function updateMyProfile(...args: Parameters<typeof updateMyProfile__impl>) { return safeAction(() => updateMyProfile__impl(...args)); }
export async function inviteTeamMember(...args: Parameters<typeof inviteTeamMember__impl>) { return safeAction(() => inviteTeamMember__impl(...args)); }
export async function updateMemberRole(...args: Parameters<typeof updateMemberRole__impl>) { return safeAction(() => updateMemberRole__impl(...args)); }
export async function changeMyPassword(...args: Parameters<typeof changeMyPassword__impl>) { return safeAction(() => changeMyPassword__impl(...args)); }
export async function resendInvite(...args: Parameters<typeof resendInvite__impl>) { return safeAction(() => resendInvite__impl(...args)); }
export async function toggleMemberActive(...args: Parameters<typeof toggleMemberActive__impl>) { return safeAction(() => toggleMemberActive__impl(...args)); }
