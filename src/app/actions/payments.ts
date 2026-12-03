"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { AuthError, assertOwns, assertWorkspace, requireAdminCtx, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";

type PaymentMethod = "EFECTIVO" | "TRANSFERENCIA" | "TARJETA" | "CHEQUE" | "FINANCIAMIENTO" | "OTRO";

async function registerPayment__impl(
  workspaceId: string,
  dealId: string,
  amount: number,
  currency: string,
  method: PaymentMethod,
  paidAt: string,
  note?: string,
) {
  const ctx = await requireCtx();
  assertWorkspace(ctx, workspaceId);
  await assertOwns("deal", dealId, workspaceId);
  if (currency !== "DOP" && currency !== "USD") throw new AuthError("Moneda no válida.");
  if (!Number.isFinite(amount) || amount <= 0) throw new AuthError("Monto no válido.");
  const deal = await prisma.deal.findUnique({ where: { id: dealId }, select: { leadId: true } });
  if (!deal) throw new UserError("Negocio no encontrado");

  await prisma.$transaction([
    prisma.payment.create({
      data: { workspaceId, dealId, amount, currency, method, note: note || null, paidAt: new Date(paidAt) },
    }),
    prisma.activity.create({
      data: {
        workspaceId,
        leadId: deal.leadId,
        type: "NOTE_ADDED",
        description: `Pago registrado: ${new Intl.NumberFormat("es-DO", { style: "currency", currency: currency === "USD" ? "USD" : "DOP", maximumFractionDigits: 0 }).format(amount)}`,
      },
    }),
  ]);

  revalidatePath("/conversaciones");
  revalidatePath("/leads");
  revalidatePath("/negocios");
}

async function deletePayment__impl(paymentId: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("payment", paymentId, ctx.workspace.id);
  await prisma.payment.delete({ where: { id: paymentId } });
  revalidatePath("/conversaciones");
  revalidatePath("/leads");
  revalidatePath("/negocios");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function registerPayment(...args: Parameters<typeof registerPayment__impl>) { return safeAction(() => registerPayment__impl(...args)); }
export async function deletePayment(...args: Parameters<typeof deletePayment__impl>) { return safeAction(() => deletePayment__impl(...args)); }
