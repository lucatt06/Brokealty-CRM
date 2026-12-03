"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";

async function requireAdmin() {
  const ctx = await getActiveWorkspace();
  if (!ctx || (ctx.role !== "ADMIN" && !ctx.isSuperAdmin)) {
    throw new UserError("Solo un Administrador puede hacer esto.");
  }
  return ctx;
}

// ── Reglas de comisión ──────────────────────────────────
type RuleInput = { name: string; calcType: "PERCENT_OF_VALUE" | "FIXED_AMOUNT"; percent?: number | null; fixedAmount?: number | null };

/** Valida y normaliza una regla: nombre obligatorio, % entre 0 y 100 o monto fijo mayor que 0. */
function normalizeRule(data: RuleInput) {
  const name = data.name.trim();
  if (!name) throw new UserError("La regla necesita un nombre.");
  if (data.calcType === "FIXED_AMOUNT") {
    const fixed = Number(data.fixedAmount);
    if (!Number.isFinite(fixed) || fixed <= 0) throw new UserError("Indica un monto fijo mayor que 0.");
    return { name, calcType: data.calcType, percent: null, fixedAmount: fixed };
  }
  if (data.calcType !== "PERCENT_OF_VALUE") throw new UserError("Tipo de cálculo inválido.");
  const pct = Number(data.percent);
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw new UserError("El porcentaje debe estar entre 0 y 100.");
  return { name, calcType: data.calcType, percent: pct, fixedAmount: null };
}

/**
 * Al cerrar una venta se aplica UNA sola regla (la activa). Para que no haya ambigüedad,
 * activar o crear una regla desactiva las demás del workspace.
 */
async function createCommissionRule__impl(workspaceId: string, data: RuleInput) {
  const ctx0 = await requireAdminCtx();
  assertWorkspace(ctx0, workspaceId);
  await requireAdmin();
  const rule = normalizeRule(data);
  await prisma.$transaction([
    prisma.commissionRule.updateMany({ where: { workspaceId, isActive: true }, data: { isActive: false } }),
    prisma.commissionRule.create({ data: { workspaceId, ...rule, isActive: true } }),
  ]);
  revalidatePath("/comisiones");
}

async function updateCommissionRule__impl(id: string, data: RuleInput) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commissionRule", id, ctx0.workspace.id);
  await requireAdmin();
  await prisma.commissionRule.update({ where: { id }, data: normalizeRule(data) });
  revalidatePath("/comisiones");
}

async function toggleCommissionRuleActive__impl(id: string, isActive: boolean) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commissionRule", id, ctx0.workspace.id);
  await requireAdmin();
  await prisma.$transaction([
    ...(isActive
      ? [prisma.commissionRule.updateMany({ where: { workspaceId: ctx0.workspace.id, isActive: true, id: { not: id } }, data: { isActive: false } })]
      : []),
    prisma.commissionRule.update({ where: { id }, data: { isActive } }),
  ]);
  revalidatePath("/comisiones");
}

async function deleteCommissionRule__impl(id: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commissionRule", id, ctx0.workspace.id);
  await requireAdmin();
  // Las comisiones ya calculadas se conservan (ruleId pasa a null).
  await prisma.commissionRule.delete({ where: { id } });
  revalidatePath("/comisiones");
}

// ── Comisiones ───────────────────────────────────────────
async function assertCommissionStatus(id: string, expected: "PENDING" | "APPROVED", message: string) {
  const c = await prisma.commission.findUnique({ where: { id }, select: { status: true } });
  if (c?.status !== expected) throw new UserError(message);
}

async function approveCommission__impl(commissionId: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commission", commissionId, ctx0.workspace.id);
  const ctx = await requireAdmin();
  await assertCommissionStatus(commissionId, "PENDING", "Solo se pueden aprobar comisiones pendientes.");
  await prisma.commission.update({
    where: { id: commissionId },
    data: { status: "APPROVED", approvedByUserId: ctx.user.id, approvedAt: new Date(), rejectionReason: null },
  });
  revalidatePath("/comisiones");
}

async function rejectCommission__impl(commissionId: string, reason: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commission", commissionId, ctx0.workspace.id);
  const ctx = await requireAdmin();
  if (!reason.trim()) throw new UserError("Indica el motivo del rechazo.");
  await assertCommissionStatus(commissionId, "PENDING", "Solo se pueden rechazar comisiones pendientes.");
  await prisma.commission.update({
    where: { id: commissionId },
    data: { status: "REJECTED", approvedByUserId: ctx.user.id, approvedAt: new Date(), rejectionReason: reason.trim() },
  });
  revalidatePath("/comisiones");
}

async function markCommissionPaid__impl(commissionId: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commission", commissionId, ctx0.workspace.id);
  await requireAdmin();
  await assertCommissionStatus(commissionId, "APPROVED", "Solo se pueden pagar comisiones aprobadas.");
  await prisma.commission.update({
    where: { id: commissionId },
    data: { status: "PAID", paidAt: new Date() },
  });
  revalidatePath("/comisiones");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function createCommissionRule(...args: Parameters<typeof createCommissionRule__impl>) { return safeAction(() => createCommissionRule__impl(...args)); }
export async function updateCommissionRule(...args: Parameters<typeof updateCommissionRule__impl>) { return safeAction(() => updateCommissionRule__impl(...args)); }
export async function toggleCommissionRuleActive(...args: Parameters<typeof toggleCommissionRuleActive__impl>) { return safeAction(() => toggleCommissionRuleActive__impl(...args)); }
export async function deleteCommissionRule(...args: Parameters<typeof deleteCommissionRule__impl>) { return safeAction(() => deleteCommissionRule__impl(...args)); }
export async function approveCommission(...args: Parameters<typeof approveCommission__impl>) { return safeAction(() => approveCommission__impl(...args)); }
export async function rejectCommission(...args: Parameters<typeof rejectCommission__impl>) { return safeAction(() => rejectCommission__impl(...args)); }
export async function markCommissionPaid(...args: Parameters<typeof markCommissionPaid__impl>) { return safeAction(() => markCommissionPaid__impl(...args)); }
