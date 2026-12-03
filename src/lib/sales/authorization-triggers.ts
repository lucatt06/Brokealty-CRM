import { prisma } from "@/lib/prisma";
import type { AuthorizationTrigger } from "@prisma/client";

type EvaluableSalesOrder = { salePrice: number; currency: string; paymentMethod: string };
type EvaluableProperty = { minimumPrice: number | null; priceDOP: number | null; priceUSD: number | null };

/**
 * Evalúa las AuthorizationRule activas del workspace contra una orden — si no hay
 * ninguna regla activa, no se exige autorización para nadie (Documento 7, sección
 * 16.4: nunca hardcodear umbrales, todo configurable en BD).
 */
const money = (v: number, currency: string) =>
  new Intl.NumberFormat("es-DO", { style: "currency", currency: currency === "USD" ? "USD" : "DOP", maximumFractionDigits: 0 }).format(v);
const PAYMENT_LABEL: Record<string, string> = { FINANCIAMIENTO_BANCARIO: "financiamiento bancario", MIXTO: "pago mixto" };

export async function evaluateAuthorizationTriggers(
  workspaceId: string,
  order: EvaluableSalesOrder,
  property: EvaluableProperty
): Promise<{ trigger: AuthorizationTrigger; detail: string }[]> {
  const rules = await prisma.authorizationRule.findMany({ where: { workspaceId, isActive: true } });
  const triggered: { trigger: AuthorizationTrigger; detail: string }[] = [];

  for (const rule of rules) {
    if (rule.trigger === "BELOW_MINIMUM_PRICE" && property.minimumPrice != null && order.salePrice < property.minimumPrice) {
      triggered.push({ trigger: rule.trigger, detail: `Precio ${money(order.salePrice, order.currency)} por debajo del mínimo ${money(property.minimumPrice, order.currency)}` });
    }
    if (rule.trigger === "DISCOUNT_THRESHOLD" && rule.discountPercentThreshold != null) {
      const publicPrice = order.currency === "USD" ? property.priceUSD : property.priceDOP;
      if (publicPrice && publicPrice > 0) {
        const discountPercent = ((publicPrice - order.salePrice) / publicPrice) * 100;
        if (discountPercent > rule.discountPercentThreshold) {
          triggered.push({ trigger: rule.trigger, detail: `Descuento de ${discountPercent.toFixed(1)}% (máximo permitido ${rule.discountPercentThreshold}%)` });
        }
      }
    }
    if (rule.trigger === "FINANCED_SALE" && (order.paymentMethod === "FINANCIAMIENTO_BANCARIO" || order.paymentMethod === "MIXTO")) {
      triggered.push({ trigger: rule.trigger, detail: `Forma de pago: ${PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod}` });
    }
    if (rule.trigger === "HIGH_VALUE" && rule.amountThreshold != null && order.salePrice > rule.amountThreshold) {
      triggered.push({ trigger: rule.trigger, detail: `Monto ${money(order.salePrice, order.currency)} supera ${money(rule.amountThreshold, order.currency)}` });
    }
  }

  return triggered;
}

