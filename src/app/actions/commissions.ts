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
async function createCommissionRule__impl(
  workspaceId: string,
  data: { name: string; calcType: "PERCENT_OF_VALUE" | "FIXED_AMOUNT"; percent?: number | null; fixedAmount?: number | null }
) {
  const ctx0 = await requireAdminCtx();
  assertWorkspace(ctx0, workspaceId);
  await requireAdmin();
  await prisma.commissionRule.create({
    data: {
      workspaceId,
      name: data.name.trim(),
      calcType: data.calcType,
      percent: data.percent ?? null,
      fixedAmount: data.fixedAmount ?? null,
    },
  });
  revalidatePath("/comisiones");
}

async function updateCommissionRule__impl(
  id: string,
  data: { name: string; calcType: "PERCENT_OF_VALUE" | "FIXED_AMOUNT"; percent?: number | null; fixedAmount?: number | null }
) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commissionRule", id, ctx0.workspace.id);
  await requireAdmin();
  await prisma.commissionRule.update({
    where: { id },
    data: {
      name: data.name.trim(),
      calcType: data.calcType,
      percent: data.percent ?? null,
      fixedAmount: data.fixedAmount ?? null,
    },
  });
  revalidatePath("/comisiones");
}

async function toggleCommissionRuleActive__impl(id: string, isActive: boolean) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commissionRule", id, ctx0.workspace.id);
  await requireAdmin();
  await prisma.commissionRule.update({ where: { id }, data: { isActive } });
  revalidatePath("/comisiones");
}

async function deleteCommissionRule__impl(id: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commissionRule", id, ctx0.workspace.id);
  await requireAdmin();
  await prisma.commissionRule.delete({ where: { id } });
  revalidatePath("/comisiones");
}

// ── Comisiones ───────────────────────────────────────────
async function approveCommission__impl(commissionId: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commission", commissionId, ctx0.workspace.id);
  const ctx = await requireAdmin();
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
  await prisma.commission.update({
    where: { id: commissionId },
    data: { status: "REJECTED", approvedByUserId: ctx.user.id, approvedAt: new Date(), rejectionReason: reason.trim() || null },
  });
  revalidatePath("/comisiones");
}

async function markCommissionPaid__impl(commissionId: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("commission", commissionId, ctx0.workspace.id);
  await requireAdmin();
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
