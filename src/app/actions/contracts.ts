"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireAdminCtx, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { renderContractPdf } from "@/lib/pdf/contract-pdf";
import { uploadContractPdf } from "@/lib/storage/upload-contract-pdf";

// ── Plantillas ───────────────────────────────────────────────────
function validateTemplate(data: { name: string; documentType: string; bodyTemplate: string }) {
  if (!data.name.trim()) throw new UserError("La plantilla necesita un nombre.");
  if (!data.documentType.trim()) throw new UserError("Indica el tipo de documento.");
  if (!data.bodyTemplate.trim()) throw new UserError("El contenido de la plantilla está vacío.");
}

async function createContractTemplate__impl(workspaceId: string, data: { name: string; documentType: string; bodyTemplate: string }) {
  const ctx = await requireAdminCtx("Solo un Administrador puede administrar plantillas de contrato.");
  assertWorkspace(ctx, workspaceId);
  validateTemplate(data);
  await prisma.contractTemplate.create({
    data: { workspaceId, name: data.name.trim(), documentType: data.documentType.trim(), bodyTemplate: data.bodyTemplate },
  });
  revalidatePath("/configuracion");
}

async function updateContractTemplate__impl(id: string, data: { name: string; documentType: string; bodyTemplate: string }) {
  const ctx = await requireAdminCtx("Solo un Administrador puede administrar plantillas de contrato.");
  await assertOwns("contractTemplate", id, ctx.workspace.id);
  validateTemplate(data);
  await prisma.contractTemplate.update({
    where: { id },
    data: { name: data.name.trim(), documentType: data.documentType.trim(), bodyTemplate: data.bodyTemplate },
  });
  revalidatePath("/configuracion");
}

async function toggleContractTemplateActive__impl(id: string, isActive: boolean) {
  const ctx = await requireAdminCtx("Solo un Administrador puede administrar plantillas de contrato.");
  await assertOwns("contractTemplate", id, ctx.workspace.id);
  await prisma.contractTemplate.update({ where: { id }, data: { isActive } });
  revalidatePath("/configuracion");
}

/** Los contratos ya generados conservan su texto (templateId pasa a null). */
async function deleteContractTemplate__impl(id: string) {
  const ctx = await requireAdminCtx("Solo un Administrador puede administrar plantillas de contrato.");
  await assertOwns("contractTemplate", id, ctx.workspace.id);
  await prisma.contractTemplate.delete({ where: { id } });
  revalidatePath("/configuracion");
}

/** Placeholders simples {{cliente.nombre}} — reemplazo de texto, no motor de templating (así lo describe el Documento 5). */
function resolvePlaceholders(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+\.\w+)\}\}/g, (match, key) => values[key] ?? match);
}

async function generateContract__impl(salesOrderId: string, templateId: string) {
  const ctx = await requireCtx();
  await assertOwns("salesOrder", salesOrderId, ctx.workspace.id);
  await assertOwns("contractTemplate", templateId, ctx.workspace.id);

  const [order, template] = await Promise.all([
    prisma.salesOrder.findUnique({
      where: { id: salesOrderId },
      include: {
        lead: { select: { firstName: true, lastName: true, phone: true } },
        property: { select: { title: true, sector: true, city: true, address: true } },
        soldBy: { select: { name: true } },
      },
    }),
    prisma.contractTemplate.findUnique({ where: { id: templateId } }),
  ]);
  if (!order) throw new UserError("Orden de venta no encontrada.");
  if (!template) throw new UserError("Plantilla no encontrada.");

  const values: Record<string, string> = {
    "cliente.nombre": `${order.lead.firstName} ${order.lead.lastName ?? ""}`.trim(),
    "cliente.telefono": order.lead.phone,
    "propiedad.info": order.property.title,
    "propiedad.direccion": [order.property.address, order.property.sector, order.property.city].filter(Boolean).join(", ") || "—",
    "orden.numero": order.orderNumber,
    "orden.precio": new Intl.NumberFormat("es-DO", { style: "currency", currency: order.currency, minimumFractionDigits: 0 }).format(order.salePrice),
    "orden.moneda": order.currency,
    "orden.fecha": new Intl.DateTimeFormat("es-DO", { dateStyle: "medium" }).format(new Date()),
    "agente.nombre": order.soldBy.name,
  };
  const renderedBody = resolvePlaceholders(template.bodyTemplate, values);

  const contract = await prisma.contract.create({
    data: {
      workspaceId: order.workspaceId, salesOrderId, templateId, renderedBody,
      generatedById: ctx.user.id, status: "GENERADO",
    },
  });

  try {
    const buffer = await renderContractPdf({ workspaceName: ctx.workspace.name, documentType: template.documentType, renderedBody, generatedAt: new Date() });
    const documentUrl = await uploadContractPdf(buffer, contract.id);
    await prisma.contract.update({ where: { id: contract.id }, data: { documentUrl } });
  } catch (err) {
    console.error("Fallo generando/subiendo el PDF del contrato:", err);
  }

  await prisma.activity.create({
    data: { workspaceId: order.workspaceId, leadId: order.leadId, type: "CONTRACT_GENERADO", description: `Contrato generado (${template.name})`, metadata: { salesOrderId, contractId: contract.id } },
  });

  revalidatePath(`/ordenes-venta/${salesOrderId}`);
  return { contractId: contract.id };
}

async function markContractSent__impl(contractId: string) {
  const ctx = await requireCtx();
  await assertOwns("contract", contractId, ctx.workspace.id);
  const current = await prisma.contract.findUnique({ where: { id: contractId }, select: { status: true } });
  if (current?.status !== "GENERADO") throw new UserError("Solo se puede marcar como enviado un contrato recién generado.");
  const contract = await prisma.contract.update({ where: { id: contractId }, data: { status: "ENVIADO", sentAt: new Date() }, select: { salesOrderId: true } });
  revalidatePath(`/ordenes-venta/${contract.salesOrderId}`);
}

/** FIRMADO es inmutable (Documento 7, sección 7.2) — solo se anula y se genera uno nuevo. */
async function markContractSigned__impl(contractId: string) {
  const ctx = await requireCtx();
  await assertOwns("contract", contractId, ctx.workspace.id);
  const contract = await prisma.contract.findUnique({ where: { id: contractId }, select: { status: true, workspaceId: true, salesOrderId: true } });
  if (!contract) throw new UserError("Contrato no encontrado.");
  if (contract.status === "FIRMADO") throw new UserError("Este contrato ya está firmado.");
  if (contract.status === "ANULADO") throw new UserError("Este contrato está anulado.");

  await prisma.contract.update({ where: { id: contractId }, data: { status: "FIRMADO", signedAt: new Date() } });
  await prisma.activity.create({
    data: { workspaceId: contract.workspaceId, type: "CONTRACT_FIRMADO", description: "Contrato firmado", metadata: { salesOrderId: contract.salesOrderId, contractId } },
  });
  revalidatePath(`/ordenes-venta/${contract.salesOrderId}`);
}

async function voidContract__impl(contractId: string) {
  const ctx = await requireAdminCtx("Solo un Administrador puede anular contratos.");
  await assertOwns("contract", contractId, ctx.workspace.id);
  const current = await prisma.contract.findUnique({ where: { id: contractId }, select: { status: true } });
  if (current?.status === "ANULADO") throw new UserError("Este contrato ya está anulado.");
  const contract = await prisma.contract.update({ where: { id: contractId }, data: { status: "ANULADO" }, select: { salesOrderId: true } });
  revalidatePath(`/ordenes-venta/${contract.salesOrderId}`);
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function createContractTemplate(...args: Parameters<typeof createContractTemplate__impl>) { return safeAction(() => createContractTemplate__impl(...args)); }
export async function updateContractTemplate(...args: Parameters<typeof updateContractTemplate__impl>) { return safeAction(() => updateContractTemplate__impl(...args)); }
export async function toggleContractTemplateActive(...args: Parameters<typeof toggleContractTemplateActive__impl>) { return safeAction(() => toggleContractTemplateActive__impl(...args)); }
export async function deleteContractTemplate(...args: Parameters<typeof deleteContractTemplate__impl>) { return safeAction(() => deleteContractTemplate__impl(...args)); }
export async function generateContract(...args: Parameters<typeof generateContract__impl>) { return safeAction(() => generateContract__impl(...args)); }
export async function markContractSent(...args: Parameters<typeof markContractSent__impl>) { return safeAction(() => markContractSent__impl(...args)); }
export async function markContractSigned(...args: Parameters<typeof markContractSigned__impl>) { return safeAction(() => markContractSigned__impl(...args)); }
export async function voidContract(...args: Parameters<typeof voidContract__impl>) { return safeAction(() => voidContract__impl(...args)); }
