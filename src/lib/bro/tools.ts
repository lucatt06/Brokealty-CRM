import type Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@/lib/prisma";
import { cleanDisplayName } from "@/lib/leads/contact-name";
import { ACTION_REGISTRY } from "@/lib/actions/registry";
import { buildLeadContext, messageLine } from "@/lib/bro/context";

/**
 * Herramientas de Bro. Todas operan SOLO sobre el contacto abierto (ctx.leadId, ya verificado) y el workspace
 * de la sesión. Deliberadamente NO incluye enviar mensajes/ubicaciones al cliente: Bro redacta borradores
 * (draft_reply) y la persona decide enviarlos. Así un texto malicioso del cliente no puede hacer que Bro le escriba a nadie.
 */
export const BRO_ACTION_KEYS = [
  "search_inventory",
  "create_task",
  "create_note",
  "update_user_details",
  "change_stage",
  "add_tag",
  "remove_tag",
  "get_availability",
  "book_appointment",
] as const;

const DRAFT_REPLY: Anthropic.Tool = {
  name: "draft_reply",
  description:
    "Prepara un borrador de mensaje para enviarle al cliente. NO lo envía: la persona lo revisa y decide. Úsala siempre que te pidan escribirle, responderle o hacerle seguimiento.",
  input_schema: {
    type: "object",
    properties: { text: { type: "string", description: "Texto del mensaje, listo para enviar, en el tono del equipo" } },
    required: ["text"],
  },
};

const UPDATE_NAME: Anthropic.Tool = {
  name: "update_contact_name",
  description: "Corrige el nombre del contacto (nombre y apellido).",
  input_schema: {
    type: "object",
    properties: { firstName: { type: "string" }, lastName: { type: "string" } },
    required: ["firstName"],
  },
};

const READ_HISTORY: Anthropic.Tool = {
  name: "read_history",
  description:
    "Busca o lee mensajes y actividad ANTIGUOS de este contacto que no caben en tu contexto (el contexto solo trae lo más reciente). " +
    "Filtra por texto (query) y/o por fecha (before = ISO 8601: solo lo anterior a esa fecha). Devuelve lo más reciente que cumpla.",
  input_schema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Texto a buscar (sin distinguir mayúsculas). Vacío = solo por fecha" },
      before: { type: "string", description: "Fecha ISO 8601; solo resultados anteriores a ella" },
      limit: { type: "number", description: "Máximo de resultados (1-60, por defecto 30)" },
    },
  },
};

const FIND_LEADS: Anthropic.Tool = {
  name: "find_leads",
  description: "Busca contactos del workspace por nombre, teléfono o email. Devuelve id, nombre, etapa y último movimiento. Úsala para ubicar a un cliente antes de abrirlo.",
  input_schema: { type: "object", properties: { query: { type: "string", description: "Nombre, teléfono o email (parcial)" } }, required: ["query"] },
};

const OPEN_LEAD: Anthropic.Tool = {
  name: "open_lead",
  description: "Abre la ficha COMPLETA de un contacto (conversaciones, notas, tareas, citas, historial). Después de abrirlo, el resto de tus herramientas (crear tarea, nota, etapa, cita, borrador, read_history…) actúan sobre ese contacto.",
  input_schema: { type: "object", properties: { leadId: { type: "string", description: "id devuelto por find_leads" } }, required: ["leadId"] },
};

export function broTools(general = false): Anthropic.Tool[] {
  if (general) {
    const fromRegistry = BRO_ACTION_KEYS.map((k) => ACTION_REGISTRY[k]?.anthropicSchema).filter((t): t is Anthropic.Tool => Boolean(t));
    return [FIND_LEADS, OPEN_LEAD, READ_HISTORY, ...fromRegistry, DRAFT_REPLY, UPDATE_NAME];
  }
  const fromRegistry = BRO_ACTION_KEYS.map((k) => ACTION_REGISTRY[k]?.anthropicSchema).filter((t): t is Anthropic.Tool => Boolean(t));
  return [READ_HISTORY, ...fromRegistry, DRAFT_REPLY, UPDATE_NAME];
}

export type BroToolResult = { content: string; draft?: string; action?: string };

export async function runBroTool(
  name: string,
  input: unknown,
  ctx: { workspaceId: string; leadId: string | null; conversationId: string | null }
): Promise<BroToolResult> {
  if (name === "find_leads") {
    const q = String((input as { query?: unknown })?.query ?? "").trim().slice(0, 100);
    if (!q) return { content: "Escribe qué buscar." };
    const digits = q.replace(/\D/g, "");
    const found = await prisma.lead.findMany({
      where: {
        workspaceId: ctx.workspaceId,
        OR: [
          ...q.split(/\s+/).slice(0, 3).flatMap((w) => [{ firstName: { contains: w, mode: "insensitive" as const } }, { lastName: { contains: w, mode: "insensitive" as const } }]),
          { email: { contains: q, mode: "insensitive" as const } },
          ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
        ],
      },
      orderBy: { updatedAt: "desc" }, take: 10,
      select: { id: true, firstName: true, lastName: true, phone: true, updatedAt: true },
    });
    if (!found.length) return { content: "No encontré contactos con ese criterio." };
    return { content: found.map((l) => `${l.id} · ${[l.firstName, l.lastName].filter(Boolean).join(" ")} · ${l.phone ?? "sin teléfono"} · actualizado ${l.updatedAt.toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo" })}`).join("\n") };
  }
  if (name === "open_lead") {
    const id = String((input as { leadId?: unknown })?.leadId ?? "");
    const owned = id ? await prisma.lead.findFirst({ where: { id, workspaceId: ctx.workspaceId }, select: { id: true } }) : null;
    if (!owned) return { content: "No encontré ese contacto." };
    ctx.leadId = owned.id;
    return { content: (await buildLeadContext(ctx.workspaceId, owned.id)).slice(0, 30_000) };
  }
  const NEEDS_LEAD = name === "read_history" || name === "update_contact_name" || (BRO_ACTION_KEYS as readonly string[]).includes(name);
  if (NEEDS_LEAD && !ctx.leadId) return { content: "Primero abre un contacto con find_leads y open_lead." };
  const leadId = ctx.leadId as string;
  if (name === "draft_reply") {
    const text = String((input as { text?: unknown })?.text ?? "").trim().slice(0, 4000);
    if (!text) return { content: "El borrador estaba vacío." };
    return { content: "Borrador listo. La persona lo verá y decidirá si lo envía. No digas que ya fue enviado.", draft: text };
  }
  if (name === "read_history") {
    const i = (input ?? {}) as { query?: unknown; before?: unknown; limit?: unknown };
    const query = typeof i.query === "string" ? i.query.trim().slice(0, 200) : "";
    const before = typeof i.before === "string" && !isNaN(Date.parse(i.before)) ? new Date(i.before) : null;
    const limit = Math.min(Math.max(Number(i.limit) || 30, 1), 60);
    const convos = await prisma.conversation.findMany({ where: { workspaceId: ctx.workspaceId, leadId: leadId }, select: { id: true } });
    const [msgs, acts] = await Promise.all([
      convos.length
        ? prisma.message.findMany({
            where: { conversationId: { in: convos.map((c) => c.id) }, deletedAt: null, ...(before ? { sentAt: { lt: before } } : {}), ...(query ? { content: { contains: query, mode: "insensitive" } } : {}) },
            orderBy: { sentAt: "desc" }, take: limit,
            select: { direction: true, content: true, sentAt: true, channel: true, mediaType: true },
          })
        : Promise.resolve([]),
      prisma.activity.findMany({
        where: { workspaceId: ctx.workspaceId, leadId: leadId, type: { notIn: ["MESSAGE_SENT", "MESSAGE_RECEIVED"] }, ...(before ? { createdAt: { lt: before } } : {}), ...(query ? { description: { contains: query, mode: "insensitive" } } : {}) },
        orderBy: { createdAt: "desc" }, take: Math.ceil(limit / 2),
        select: { type: true, description: true, createdAt: true },
      }),
    ]);
    const lines = [
      ...msgs.reverse().map(messageLine),
      ...acts.reverse().map((a) => `[${a.createdAt.toLocaleString("es-DO", { timeZone: "America/Santo_Domingo" })}] ${a.type}: ${a.description.slice(0, 400)}`),
    ];
    const text = lines.length ? `<historial>\n${lines.join("\n")}\n</historial>` : "No encontré nada con ese criterio.";
    return { content: text.slice(0, 14_000) };
  }
  if (name === "update_contact_name") {
    const i = input as { firstName?: unknown; lastName?: unknown };
    const first = cleanDisplayName(typeof i.firstName === "string" ? i.firstName : "");
    const last = cleanDisplayName(typeof i.lastName === "string" ? i.lastName : "") || null;
    if (!first) return { content: "El nombre no puede estar vacío." };
    await prisma.lead.updateMany({ where: { id: leadId, workspaceId: ctx.workspaceId }, data: { firstName: first, lastName: last } });
    return { content: `Nombre actualizado a "${[first, last].filter(Boolean).join(" ")}".`, action: `Nombre corregido: ${[first, last].filter(Boolean).join(" ")}` };
  }
  if (!(BRO_ACTION_KEYS as readonly string[]).includes(name)) return { content: `La herramienta "${name}" no está disponible.` };
  const tool = ACTION_REGISTRY[name];
  if (!tool) return { content: `La herramienta "${name}" no está disponible.` };
  try {
    const result = await tool.execute(input, { workspaceId: ctx.workspaceId, leadId: leadId, conversationId: ctx.conversationId, agentId: null });
    // search_inventory y get_availability solo consultan: no se listan como "acción realizada".
    const readOnly = name === "search_inventory" || name === "get_availability";
    return { content: result, action: readOnly ? undefined : result };
  } catch (e) {
    return { content: `Error ejecutando "${name}": ${e instanceof Error ? e.message : "error desconocido"}` };
  }
}
