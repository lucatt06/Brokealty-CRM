import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Datos que necesita la vista de conversación (chat + panel del contacto). Los usan /conversaciones y el panel lateral de /negocios. */
export const conversationInclude = {
  lead: {
    select: {
      id: true, workspaceId: true,
      firstName: true, lastName: true, phone: true, stage: true, score: true, source: true,
      activities: {
        select: { id: true, type: true, description: true, userId: true, createdAt: true, metadata: true },
        orderBy: { createdAt: "asc" },
      },
      deals: {
        select: {
          id: true, status: true, value: true, currency: true,
          stage: { select: { id: true, name: true, color: true } },
          property: { select: { title: true } },
          payments: {
            select: { id: true, amount: true, currency: true, method: true, note: true, paidAt: true },
            orderBy: { paidAt: "desc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      tasks: {
        select: { id: true, title: true, description: true, status: true, priority: true, dueAt: true, completedAt: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      },
      appointments: {
        select: { id: true, title: true, notes: true, type: true, status: true, startAt: true, endAt: true, location: true, createdAt: true },
        orderBy: { startAt: "desc" },
      },
      // Campañas que este contacto recibió (para el filtro "Campaña" de la bandeja).
      campaignRecipients: {
        where: { status: "SENT" },
        select: { campaign: { select: { id: true, name: true } } },
      },
    },
  },
  messages: { orderBy: { sentAt: "asc" } },
} satisfies Prisma.ConversationInclude;

type ConversationRow = Prisma.ConversationGetPayload<{ include: typeof conversationInclude }>;

export function serializeConversations(conversations: ConversationRow[]) {
  return conversations.map((c) => ({
    ...c,
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    messages: c.messages.map((m) => ({ ...m, sentAt: m.sentAt.toISOString(), reactions: (m.reactions ?? null) as Record<string, string> | null, editedAt: m.editedAt?.toISOString() ?? null, deletedAt: m.deletedAt?.toISOString() ?? null })),
    lead: c.lead ? {
      ...c.lead,
      campaigns: c.lead.campaignRecipients.map((r) => r.campaign),
      activities: c.lead.activities.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      deals: c.lead.deals.map((d) => ({
        ...d,
        payments: d.payments.map((p) => ({ ...p, paidAt: p.paidAt.toISOString() })),
      })),
      tasks: c.lead.tasks.map((t) => ({
        ...t,
        dueAt: t.dueAt?.toISOString() ?? null,
        completedAt: t.completedAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
      })),
      appointments: c.lead.appointments.map((a) => ({
        ...a,
        startAt: a.startAt.toISOString(),
        endAt: a.endAt.toISOString(),
        createdAt: a.createdAt.toISOString(),
      })),
    } : null,
  }));
}

/** Conversaciones de un lead (siempre filtradas por workspace). */
export async function loadLeadConversations(workspaceId: string, leadId: string) {
  const rows = await prisma.conversation.findMany({
    where: { workspaceId, leadId },
    include: conversationInclude,
    orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
  });
  return serializeConversations(rows);
}

/** Propiedades para el selector de "crear negocio" del chat. */
export async function loadConversationProperties(workspaceId: string) {
  const properties = await prisma.property.findMany({
    where: { workspaceId },
    select: { id: true, title: true, priceDOP: true, latitude: true, longitude: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return properties.map(({ latitude, longitude, ...p }) => ({ ...p, hasLocation: latitude != null && longitude != null }));
}
