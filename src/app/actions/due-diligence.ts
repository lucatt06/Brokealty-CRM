"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import type { IdDocumentType, RiskLevel } from "@prisma/client";

async function requireAdmin() {
  const ctx = await getActiveWorkspace();
  if (!ctx || (ctx.role !== "ADMIN" && !ctx.isSuperAdmin)) {
    throw new UserError("Solo un Administrador puede aprobar o rechazar una Debida Diligencia.");
  }
  return ctx;
}

/**
 * Umbrales configurables por workspace (Documento 7, sección 3.4) — sin config,
 * esos factores simplemente no aplican, no se inventa un default arbitrario.
 * isPep siempre fuerza ALTO — no es un umbral, es inherente a lo que significa PEP.
 */
async function calculateRiskLevel(workspaceId: string, input: { isPep: boolean; operationAmount?: number | null; isCashPayment?: boolean }): Promise<RiskLevel> {
  if (input.isPep) return "ALTO";

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { ddcHighRiskAmount: true, ddcCashPaymentThreshold: true },
  });

  let factors = 0;
  if (workspace?.ddcHighRiskAmount != null && input.operationAmount != null && input.operationAmount > workspace.ddcHighRiskAmount) factors++;
  if (workspace?.ddcCashPaymentThreshold != null && input.isCashPayment && input.operationAmount != null && input.operationAmount > workspace.ddcCashPaymentThreshold) factors++;

  if (factors >= 2) return "ALTO";
  if (factors === 1) return "MEDIO";
  return "BAJO";
}

type DdcInput = {
  idDocumentType: IdDocumentType;
  idDocumentNumber: string;
  idDocumentUrl?: string;
  fullLegalName: string;
  nationality?: string;
  addressLine?: string;
  addressProofUrl?: string;
  occupation?: string;
  incomeSource?: string;
  isPep: boolean;
  pepDetail?: string;
  operationAmount?: number | null;
  isCashPayment?: boolean;
};

/** `linkSalesOrderId`: si se crea desde una orden de venta, queda vinculada a esa orden. */
async function createOrUpdateDdc__impl(ddcId: string | null, leadId: string, workspaceId: string, data: DdcInput, linkSalesOrderId?: string) {
  const ctx = await requireCtx();
  assertWorkspace(ctx, workspaceId);
  await assertOwns("lead", leadId, workspaceId);
  await assertOwns("ddc", ddcId, workspaceId);
  await assertOwns("salesOrder", linkSalesOrderId, workspaceId);
  if (!data.fullLegalName?.trim()) throw new UserError("Indica el nombre legal completo.");
  if (!data.idDocumentNumber?.trim()) throw new UserError("Indica el número de documento.");
  const riskLevel = await calculateRiskLevel(workspaceId, data);
  const isHighRisk = riskLevel === "ALTO";

  const payload = {
    idDocumentType: data.idDocumentType,
    idDocumentNumber: data.idDocumentNumber.trim(),
    idDocumentUrl: data.idDocumentUrl?.trim() || null,
    fullLegalName: data.fullLegalName.trim(),
    nationality: data.nationality?.trim() || null,
    addressLine: data.addressLine?.trim() || null,
    addressProofUrl: data.addressProofUrl?.trim() || null,
    occupation: data.occupation?.trim() || null,
    incomeSource: data.incomeSource?.trim() || null,
    isPep: data.isPep,
    pepDetail: data.pepDetail?.trim() || null,
    riskLevel,
    // Regla dura (Documento 7, sección 3.2): riesgo ALTO fuerza revisión manual — nunca se auto-aprueba.
    status: isHighRisk ? ("EN_REVISION" as const) : ("PENDIENTE" as const),
  };

  let id = ddcId;
  if (ddcId) {
    await prisma.customerDueDiligence.update({ where: { id: ddcId }, data: payload });
  } else {
    id = (await prisma.customerDueDiligence.create({ data: { workspaceId, leadId, ...payload }, select: { id: true } })).id;
    await prisma.activity.create({
      data: { workspaceId, leadId, type: "NOTE_ADDED", description: "Debida Diligencia del Cliente creada" },
    });
  }
  if (linkSalesOrderId && id) {
    await prisma.salesOrder.updateMany({ where: { id: linkSalesOrderId, leadId, workspaceId }, data: { ddcId: id } });
    revalidatePath(`/ordenes-venta/${linkSalesOrderId}`);
  }
  revalidatePath(`/leads/${leadId}`);
  return { id };
}

async function approveDdc__impl(ddcId: string, notes?: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("ddc", ddcId, ctx0.workspace.id);
  const ctx = await requireAdmin();
  const ddc = await prisma.customerDueDiligence.update({
    where: { id: ddcId },
    data: { status: "APROBADO", reviewedById: ctx.user.id, reviewedAt: new Date(), reviewNotes: notes?.trim() || null, rejectionReason: null },
    select: { workspaceId: true, leadId: true },
  });
  await prisma.activity.create({
    data: { workspaceId: ddc.workspaceId, leadId: ddc.leadId, type: "DDC_APROBADO", description: "Debida Diligencia aprobada" },
  });
  revalidatePath(`/leads/${ddc.leadId}`);
}

async function rejectDdc__impl(ddcId: string, reason: string) {
  const ctx0 = await requireAdminCtx();
  await assertOwns("ddc", ddcId, ctx0.workspace.id);
  if (!reason.trim()) throw new UserError("Rechazar una Debida Diligencia requiere un motivo.");
  const ctx = await requireAdmin();
  const ddc = await prisma.customerDueDiligence.update({
    where: { id: ddcId },
    data: { status: "RECHAZADO", reviewedById: ctx.user.id, reviewedAt: new Date(), rejectionReason: reason.trim() },
    select: { workspaceId: true, leadId: true },
  });
  await prisma.activity.create({
    data: { workspaceId: ddc.workspaceId, leadId: ddc.leadId, type: "DDC_RECHAZADO", description: `Debida Diligencia rechazada — ${reason.trim()}` },
  });
  revalidatePath(`/leads/${ddc.leadId}`);
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function createOrUpdateDdc(...args: Parameters<typeof createOrUpdateDdc__impl>) { return safeAction(() => createOrUpdateDdc__impl(...args)); }
export async function approveDdc(...args: Parameters<typeof approveDdc__impl>) { return safeAction(() => approveDdc__impl(...args)); }
export async function rejectDdc(...args: Parameters<typeof rejectDdc__impl>) { return safeAction(() => rejectDdc__impl(...args)); }
