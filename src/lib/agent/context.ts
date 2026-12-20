import { prisma } from "@/lib/prisma";
import { workspaceTimezone } from "@/lib/dates";
import { CHANNEL_LABEL_ES } from "./profile";

/** Mensajes de OTROS canales del mismo contacto que se muestran al agente como memoria. */
const CROSS_CHANNEL_MESSAGES = 14;

export type ContactContext = {
  leadId: string | null;
  firstName: string;
  fullName: string;
  phone: string;
  email: string | null;
  advisorName: string | null;
  /** Texto listo para insertar en el system prompt. */
  text: string;
  /** Si hay historial previo con el contacto (en cualquier canal). */
  hasHistory: boolean;
};

function fmtDate(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("es-DO", { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true }).format(d);
}

function money(n: number | null | undefined, cur: string): string | null {
  if (n == null) return null;
  return `${cur === "USD" ? "US$" : cur === "DOP" ? "RD$" : cur + " "}${Math.round(n).toLocaleString("en-US")}`;
}

/**
 * Qué sabe el agente del contacto con quien habla: datos, asesor dueño, memoria resumida y lo ocurrido
 * en otros canales. Todo se filtra por workspaceId. La conversación actual NO se incluye (ya va en `messages`).
 */
export async function loadContactContext(args: {
  workspaceId: string;
  leadId: string | null;
  conversationId: string;
  defaultOwnerUserId: string | null;
}): Promise<ContactContext> {
  const { workspaceId, leadId, conversationId, defaultOwnerUserId } = args;
  const tz = await workspaceTimezone(workspaceId);

  const empty: ContactContext = { leadId: null, firstName: "", fullName: "", phone: "", email: null, advisorName: null, text: "", hasHistory: false };
  if (!leadId) {
    if (defaultOwnerUserId) {
      const u = await prisma.user.findUnique({ where: { id: defaultOwnerUserId }, select: { name: true } });
      empty.advisorName = u?.name ?? null;
    }
    return empty;
  }

  const lead = await prisma.lead.findFirst({
    where: { id: leadId, workspaceId },
    include: {
      assignedUser: { select: { name: true } },
      interestedProperty: { select: { title: true, projectName: true, sector: true, city: true, priceUSD: true, priceDOP: true, sku: true } },
      tags: { select: { name: true } },
    },
  });
  if (!lead) return empty;

  let advisorName = lead.assignedUser?.name ?? null;
  if (!advisorName && defaultOwnerUserId) {
    const u = await prisma.user.findUnique({ where: { id: defaultOwnerUserId }, select: { name: true } });
    advisorName = u?.name ?? null;
  }

  const now = new Date();
  const [otherMessages, appointments, tasks] = await Promise.all([
    prisma.message.findMany({
      where: { conversation: { workspaceId, leadId, id: { not: conversationId } }, content: { not: "" }, deletedAt: null },
      orderBy: { sentAt: "desc" },
      take: CROSS_CHANNEL_MESSAGES,
      select: { direction: true, channel: true, content: true, sentAt: true },
    }),
    prisma.appointment.findMany({
      where: { workspaceId, leadId, startAt: { gte: now }, status: { in: ["AGENDADA", "CONFIRMADA"] } },
      orderBy: { startAt: "asc" },
      take: 4,
      select: { title: true, type: true, startAt: true },
    }),
    prisma.task.findMany({
      where: { workspaceId, leadId, status: { in: ["PENDIENTE", "EN_PROGRESO"] } },
      orderBy: { dueAt: "asc" },
      take: 4,
      select: { title: true, dueAt: true },
    }),
  ]);

  const firstName = lead.firstName.trim();
  const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim();

  const data: string[] = [`- Nombre: ${fullName}`, `- Teléfono: ${lead.whatsapp || lead.phone}`];
  if (lead.email) data.push(`- Correo: ${lead.email}`);
  data.push(`- Origen: ${lead.source.toLowerCase()}${lead.sourceDetail ? ` (${lead.sourceDetail})` : ""}`);
  if (lead.stage) data.push(`- Etapa en el pipeline: ${lead.stage}`);
  const budget = [money(lead.budgetMin, lead.budgetCurrency), money(lead.budgetMax, lead.budgetCurrency)].filter(Boolean).join(" a ");
  if (budget) data.push(`- Presupuesto: ${budget}`);
  const wants = [
    lead.desiredListingType && lead.desiredListingType.toLowerCase(),
    lead.desiredPropertyType && lead.desiredPropertyType.toLowerCase().replace("_", " "),
    lead.desiredSector || lead.desiredCity ? `en ${[lead.desiredSector, lead.desiredCity].filter(Boolean).join(", ")}` : null,
    lead.desiredBedrooms ? `${lead.desiredBedrooms} habitaciones` : null,
  ].filter(Boolean);
  if (wants.length) data.push(`- Busca: ${wants.join(" · ")}`);
  if (lead.interestedProperty) {
    const p = lead.interestedProperty;
    const price = money(p.priceUSD, "USD") ?? money(p.priceDOP, "DOP");
    data.push(`- Propiedad de interés: ${p.title}${p.projectName ? ` (${p.projectName})` : ""}${price ? ` · ${price}` : ""}`);
  }
  if (lead.tags.length) data.push(`- Etiquetas: ${lead.tags.map((t) => t.name).join(", ")}`);
  if (lead.notes) data.push(`- Notas del equipo: ${lead.notes.slice(0, 600)}`);
  data.push(`- Asesor asignado: ${advisorName ?? "ninguno"}`);

  const parts: string[] = [`DATOS DEL CONTACTO (úsalos sin volver a preguntarlos)\n${data.join("\n")}`];

  if (lead.agentSummary) {
    parts.push(`MEMORIA DE LO CONVERSADO CON ESTE CONTACTO (en todos los canales)\n${lead.agentSummary}`);
  }

  if (otherMessages.length) {
    const lines = [...otherMessages]
      .reverse()
      .map((m) => {
        const canal = CHANNEL_LABEL_ES[m.channel] ?? m.channel;
        const who = m.direction === "INBOUND" ? "Cliente" : "Tú/equipo";
        return `[${canal} · ${fmtDate(m.sentAt, tz)}] ${who}: ${m.content.slice(0, 300)}`;
      });
    parts.push(
      `LO ÚLTIMO CONVERSADO EN OTROS CANALES (referencia: no repitas lo ya tratado y, si hace falta, menciona el canal con naturalidad, p. ej. "como le comenté por Instagram")\n${lines.join("\n")}`
    );
  }

  const pending: string[] = [];
  for (const a of appointments) pending.push(`- Cita: ${a.title} · ${fmtDate(a.startAt, tz)}`);
  for (const t of tasks) pending.push(`- Pendiente del equipo: ${t.title}${t.dueAt ? ` · ${fmtDate(t.dueAt, tz)}` : ""}`);
  if (pending.length) parts.push(`AGENDA Y PENDIENTES CON ESTE CONTACTO\n${pending.join("\n")}`);

  parts.push(`Fecha y hora actual: ${fmtDate(now, tz)} (hora de ${tz}).`);

  return {
    leadId: lead.id,
    firstName,
    fullName,
    phone: lead.whatsapp || lead.phone,
    email: lead.email,
    advisorName,
    text: parts.join("\n\n"),
    hasHistory: otherMessages.length > 0 || !!lead.agentSummary,
  };
}
