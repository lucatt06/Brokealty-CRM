"use server";

import { requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";

export type SearchHit = { kind: "lead" | "property"; id: string; title: string; subtitle: string; href: string };

/** Búsqueda global (Ctrl+K): contactos por nombre/teléfono/email y propiedades por título/código/sector, solo de la inmobiliaria activa. */
export async function globalSearch(query: string): Promise<SearchHit[]> {
  const ctx = await requireCtx();
  const q = typeof query === "string" ? query.trim().slice(0, 80) : "";
  if (q.length < 2) return [];
  const workspaceId = ctx.workspace.id;
  const words = q.split(/\s+/).filter(Boolean).slice(0, 3);
  const digits = q.replace(/\D/g, "");
  const ci = "insensitive" as const;

  const [leads, props] = await Promise.all([
    prisma.lead.findMany({
      where: {
        workspaceId, isActive: true,
        OR: [
          { AND: words.map((w) => ({ OR: [{ firstName: { contains: w, mode: ci } }, { lastName: { contains: w, mode: ci } }] })) },
          { email: { contains: q, mode: ci } },
          ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
        ],
      },
      orderBy: { updatedAt: "desc" }, take: 8,
      select: { id: true, firstName: true, lastName: true, phone: true, stage: true },
    }),
    prisma.property.findMany({
      where: {
        workspaceId,
        OR: [
          { title: { contains: q, mode: ci } }, { sku: { contains: q, mode: ci } },
          { sector: { contains: q, mode: ci } }, { city: { contains: q, mode: ci } }, { projectName: { contains: q, mode: ci } },
        ],
      },
      orderBy: { updatedAt: "desc" }, take: 6,
      select: { id: true, title: true, sku: true, sector: true, city: true, status: true },
    }),
  ]);
  return [
    ...leads.map((l) => ({ kind: "lead" as const, id: l.id, title: [l.firstName, l.lastName].filter(Boolean).join(" "), subtitle: [l.phone, l.stage].filter(Boolean).join(" · "), href: `/leads/${l.id}` })),
    ...props.map((p) => ({ kind: "property" as const, id: p.id, title: p.title, subtitle: [p.sku, p.sector ?? p.city, p.status].filter(Boolean).join(" · "), href: `/inventario/${p.id}` })),
  ];
}
