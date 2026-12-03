"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { assertOwns, assertWorkspace, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { uploadOperationDocumentFile } from "@/app/actions/storage";
import type { OperationDocumentType } from "@prisma/client";

type CreateOperationDocumentMeta = {
  workspaceId: string;
  type: OperationDocumentType;
  name: string;
  salesOrderId?: string;
  leadId?: string;
};

async function createOperationDocument__impl(formData: FormData, meta: CreateOperationDocumentMeta) {
  const ctx = await getActiveWorkspace();
  if (!ctx) throw new UserError("Sesión no válida.");
  assertWorkspace(ctx, meta.workspaceId);
  await assertOwns("salesOrder", meta.salesOrderId, ctx.workspace.id);
  await assertOwns("lead", meta.leadId, ctx.workspace.id);

  const file = formData.get("file");
  const result = await uploadOperationDocumentFile(formData);
  if (result.error) throw new UserError(result.error);

  await prisma.operationDocument.create({
    data: {
      workspaceId: meta.workspaceId, type: meta.type, name: meta.name.trim(),
      url: result.url!, mimeType: file instanceof File ? file.type : null, sizeBytes: file instanceof File ? file.size : null,
      salesOrderId: meta.salesOrderId ?? null, leadId: meta.leadId ?? null,
      uploadedById: ctx.user.id,
    },
  });

  if (meta.salesOrderId) revalidatePath(`/ordenes-venta/${meta.salesOrderId}`);
  revalidatePath("/documentos");
}

export async function deleteOperationDocument(id: string) {
  const ctx = await requireCtx();
  await assertOwns("operationDocument", id, ctx.workspace.id);
  const doc = await prisma.operationDocument.delete({ where: { id }, select: { salesOrderId: true } });
  if (doc.salesOrderId) revalidatePath(`/ordenes-venta/${doc.salesOrderId}`);
  revalidatePath("/documentos");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function createOperationDocument(...args: Parameters<typeof createOperationDocument__impl>) { return safeAction(() => createOperationDocument__impl(...args)); }
