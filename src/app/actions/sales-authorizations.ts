"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { logAuditEvent } from "@/lib/audit";
import type { AuthorizationTrigger } from "@prisma/client";

async function requireAdmin() {
  const ctx = await getActiveWorkspace();
  if (!ctx || (ctx.role !== "ADMIN" && !ctx.isSuperAdmin)) {
    throw new UserError("Solo un Administrador puede aprobar o rechazar autorizaciones de venta.");
  }
  return ctx;
}

async function approveAuthorization__impl(authorizationId: string, notes?: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("authorization", authorizationId, ctx0.workspace.id);
  const ctx = await requireAdmin();
  const auth = await prisma.salesAuthorization.update({
    where: { id: authorizationId },
    data: { status: "APROBADA", decidedById: ctx.user.id, decidedAt: new Date(), decisionNotes: notes?.trim() || null },
    select: { workspaceId: true, salesOrderId: true, trigger: true },
  });
  await prisma.activity.create({
    data: { workspaceId: auth.workspaceId, type: "AUTHORIZATION_DECIDED", description: `Autorización de venta aprobada (${auth.trigger})`, metadata: { salesOrderId: auth.salesOrderId } },
  });
  await logAuditEvent({
    actorUserId: ctx.user.id, actorName: ctx.user.name,
    workspaceId: auth.workspaceId, workspaceName: ctx.workspace.name,
    action: "SALES_AUTHORIZATION_APPROVED", details: { salesOrderId: auth.salesOrderId, trigger: auth.trigger },
  });
  revalidatePath(`/ordenes-venta/${auth.salesOrderId}`);
}

async function rejectAuthorization__impl(authorizationId: string, notes: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("authorization", authorizationId, ctx0.workspace.id);
  if (!notes.trim()) throw new UserError("Rechazar una autorización requiere un motivo.");
  const ctx = await requireAdmin();
  const auth = await prisma.salesAuthorization.update({
    where: { id: authorizationId },
    data: { status: "RECHAZADA", decidedById: ctx.user.id, decidedAt: new Date(), decisionNotes: notes.trim() },
    select: { workspaceId: true, salesOrderId: true, trigger: true },
  });
  await prisma.activity.create({
    data: { workspaceId: auth.workspaceId, type: "AUTHORIZATION_DECIDED", description: `Autorización de venta rechazada (${auth.trigger}) — ${notes.trim()}`, metadata: { salesOrderId: auth.salesOrderId } },
  });
  await logAuditEvent({
    actorUserId: ctx.user.id, actorName: ctx.user.name,
    workspaceId: auth.workspaceId, workspaceName: ctx.workspace.name,
    action: "SALES_AUTHORIZATION_REJECTED", details: { salesOrderId: auth.salesOrderId, trigger: auth.trigger, notes: notes.trim() },
  });
  revalidatePath(`/ordenes-venta/${auth.salesOrderId}`);
}

// ── Reglas de autorización (Configuración) ──────────────────────────────
type RuleInput = {
  name: string;
  trigger: AuthorizationTrigger;
  discountPercentThreshold?: number | null;
  amountThreshold?: number | null;
  requiredApproverRole?: "ADMIN" | "SUPER_ADMIN";
};

const RULE_TRIGGERS: AuthorizationTrigger[] = ["BELOW_MINIMUM_PRICE", "DISCOUNT_THRESHOLD", "FINANCED_SALE", "HIGH_VALUE"];

function validateRule(data: RuleInput) {
  if (!data.name.trim()) throw new UserError("La regla necesita un nombre.");
  if (!RULE_TRIGGERS.includes(data.trigger)) throw new UserError("Condición no válida.");
  if (data.trigger === "DISCOUNT_THRESHOLD") {
    const v = data.discountPercentThreshold;
    if (v == null || !Number.isFinite(v) || v <= 0 || v >= 100) throw new UserError("El umbral de descuento debe estar entre 0 y 100.");
  }
  if (data.trigger === "HIGH_VALUE") {
    const v = data.amountThreshold;
    if (v == null || !Number.isFinite(v) || v <= 0) throw new UserError("Indica un monto umbral mayor que 0.");
  }
}

/** Solo se guarda el umbral que corresponde a la condición elegida. */
function ruleData(data: RuleInput) {
  return {
    name: data.name.trim(), trigger: data.trigger,
    discountPercentThreshold: data.trigger === "DISCOUNT_THRESHOLD" ? data.discountPercentThreshold ?? null : null,
    amountThreshold: data.trigger === "HIGH_VALUE" ? data.amountThreshold ?? null : null,
    requiredApproverRole: data.requiredApproverRole ?? "ADMIN",
  };
}

async function createAuthorizationRule__impl(workspaceId: string, data: RuleInput) {
  const ctx0 = await requireAdminCtx();
  assertWorkspace(ctx0, workspaceId);
  await requireAdmin();
  validateRule(data);
  await prisma.authorizationRule.create({
    data: { workspaceId, ...ruleData(data) },
  });
  revalidatePath("/configuracion");
}

async function updateAuthorizationRule__impl(id: string, data: RuleInput) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("authorizationRule", id, ctx0.workspace.id);
  await requireAdmin();
  validateRule(data);
  await prisma.authorizationRule.update({ where: { id }, data: ruleData(data) });
  revalidatePath("/configuracion");
}

async function toggleAuthorizationRuleActive__impl(id: string, isActive: boolean) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("authorizationRule", id, ctx0.workspace.id);
  await requireAdmin();
  await prisma.authorizationRule.update({ where: { id }, data: { isActive } });
  revalidatePath("/configuracion");
}

async function deleteAuthorizationRule__impl(id: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("authorizationRule", id, ctx0.workspace.id);
  await requireAdmin();
  await prisma.authorizationRule.delete({ where: { id } });
  revalidatePath("/configuracion");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function approveAuthorization(...args: Parameters<typeof approveAuthorization__impl>) { return safeAction(() => approveAuthorization__impl(...args)); }
export async function rejectAuthorization(...args: Parameters<typeof rejectAuthorization__impl>) { return safeAction(() => rejectAuthorization__impl(...args)); }
export async function createAuthorizationRule(...args: Parameters<typeof createAuthorizationRule__impl>) { return safeAction(() => createAuthorizationRule__impl(...args)); }
export async function updateAuthorizationRule(...args: Parameters<typeof updateAuthorizationRule__impl>) { return safeAction(() => updateAuthorizationRule__impl(...args)); }
export async function toggleAuthorizationRuleActive(...args: Parameters<typeof toggleAuthorizationRuleActive__impl>) { return safeAction(() => toggleAuthorizationRuleActive__impl(...args)); }
export async function deleteAuthorizationRule(...args: Parameters<typeof deleteAuthorizationRule__impl>) { return safeAction(() => deleteAuthorizationRule__impl(...args)); }
