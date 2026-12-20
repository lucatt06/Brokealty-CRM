"use server";

import Anthropic from "@anthropic-ai/sdk";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { safeAction, UserError } from "@/lib/action-error";
import { requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { getWorkspaceAiKey } from "@/lib/integrations/ai-keys";
import { logAiUsage } from "@/lib/ai-usage";
import { ensureWorkspaceAgent } from "@/lib/agent/defaults";
import { runToolCallingLoop, ToolLoopError } from "@/lib/agent/tool-loop";
import { buildLayeredPrompt } from "@/lib/agent/prompt";
import {
  AGENT_MODES, MODE_LABEL, PROFILE_FIELDS, resolveChannelSettings, resolveGeneralSettings, resolveProfile, type AgentMode,
} from "@/lib/agent/profile";
import {
  applyChange, parseChange, diffPaths, restorePaths, JSON_KEYS, SNAPSHOT_SELECT, STATUS_LABEL_ES,
  type AgentSnapshot, type ConfigChange, type PathBefore,
} from "@/lib/agent/config-changes";

const MODEL = "claude-sonnet-5";
const HISTORY_LIMIT = 30;

export type HistoryEntry = {
  id: string; at: string; summary: string; source: "ui" | "ai";
  /** Valores anteriores de las columnas simples que tocó el cambio. */
  before: Partial<AgentSnapshot>;
  /** Para profile/channelSettings: solo las rutas tocadas (así deshacer un cambio viejo no pisa los nuevos). */
  jsonBefore?: Partial<Record<"profile" | "channelSettings", PathBefore[]>>;
};
export type ChangeResult = { id: string; summary: string };
export type ChatMsg = { role: "user" | "assistant"; content: string };

async function anthropicFor(workspaceId: string): Promise<{ client: Anthropic; usedSharedKey: boolean }> {
  const own = await getWorkspaceAiKey(workspaceId, "ANTHROPIC");
  const apiKey = own ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new UserError("Falta la clave de IA. Configúrala en Integraciones para poder usar el configurador y las pruebas.");
  return { client: new Anthropic({ apiKey }), usedSharedKey: !own };
}

function readHistory(raw: unknown): HistoryEntry[] {
  return Array.isArray(raw) ? (raw as HistoryEntry[]) : [];
}

/** Aplica un cambio validado, lo guarda con su punto de deshacer y devuelve la frase para el usuario. */
async function commitChange(workspaceId: string, change: ConfigChange, source: "ui" | "ai"): Promise<ChangeResult> {
  const agent = await ensureWorkspaceAgent(workspaceId);
  const current = (await prisma.aIAgent.findUniqueOrThrow({ where: { id: agent.id }, select: { ...SNAPSHOT_SELECT, configHistory: true } })) as AgentSnapshot & { configHistory: unknown };
  const applied = applyChange(current, change);
  if ("error" in applied) throw new UserError(applied.error);

  const before: Partial<AgentSnapshot> = {};
  const jsonBefore: NonNullable<HistoryEntry["jsonBefore"]> = {};
  for (const key of Object.keys(applied.patch) as (keyof AgentSnapshot)[]) {
    if ((JSON_KEYS as readonly string[]).includes(key)) {
      jsonBefore[key as "profile" | "channelSettings"] = diffPaths(current[key], applied.patch[key]);
    } else {
      (before as Record<string, unknown>)[key] = current[key];
    }
  }
  const entry: HistoryEntry = { id: crypto.randomUUID(), at: new Date().toISOString(), summary: applied.summary, source, before, jsonBefore };
  const history = [...readHistory(current.configHistory), entry].slice(-HISTORY_LIMIT);

  await prisma.aIAgent.update({
    where: { id: agent.id },
    data: { ...(applied.patch as Prisma.AIAgentUpdateInput), configHistory: history as unknown as Prisma.InputJsonValue },
  });
  revalidatePath("/agentes");
  return { id: entry.id, summary: applied.summary };
}

// ── Interruptores y formularios de la pantalla ─────────────────────────────────────────────────
async function applyAgentChange__impl(raw: unknown): Promise<ChangeResult> {
  const ctx = await requireAdminCtx();
  const change = parseChange(raw);
  if ("error" in change) throw new UserError(change.error);
  if (change.kind === "advisor" && change.userId) {
    const member = await prisma.workspaceUser.findFirst({ where: { workspaceId: ctx.workspace.id, userId: change.userId, isActive: true }, include: { user: { select: { name: true } } } });
    if (!member) throw new UserError("Ese usuario no pertenece a esta inmobiliaria.");
    change.userName = member.user.name;
  }
  return commitChange(ctx.workspace.id, change, "ui");
}

// ── Deshacer ───────────────────────────────────────────────────────────────────────────────────
async function undoAgentChange__impl(entryId?: string): Promise<{ summary: string } | null> {
  const ctx = await requireAdminCtx();
  const agent = await ensureWorkspaceAgent(ctx.workspace.id);
  const history = readHistory(agent.configHistory);
  const entry = entryId ? history.find((h) => h.id === entryId) : history[history.length - 1];
  if (!entry) return null;
  const rest = history.filter((h) => h.id !== entry.id);
  const data: Prisma.AIAgentUpdateInput = { ...(entry.before as Prisma.AIAgentUpdateInput), configHistory: rest as unknown as Prisma.InputJsonValue };
  for (const key of JSON_KEYS) {
    const paths = entry.jsonBefore?.[key];
    if (paths?.length) data[key] = restorePaths(agent[key], paths) as Prisma.InputJsonValue;
  }
  await prisma.aIAgent.update({ where: { id: agent.id }, data });
  revalidatePath("/agentes");
  return { summary: entry.summary };
}

// ── Configurador con IA ────────────────────────────────────────────────────────────────────────
const CONFIGURATOR_TOOLS: Anthropic.Tool[] = [
  {
    name: "update_profile",
    description:
      "Cambia un dato del perfil base del agente. Campos de texto: agentName (nombre), businessDescription (qué vende la inmobiliaria), tone (personalidad y forma de hablar), goal (objetivo), handoverRules (cuándo pasar a su asesor), extra (instrucciones adicionales libres). Campos de lista (value = arreglo de frases cortas, reemplaza la lista completa): qualifyingTopics (temas para conocer al cliente), neverDo (cosas que nunca debe hacer).",
    input_schema: {
      type: "object",
      properties: {
        field: { type: "string", enum: [...PROFILE_FIELDS] },
        value: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
      },
      required: ["field", "value"],
    },
  },
  {
    name: "update_channel_setting",
    description:
      "Ajusta cómo habla el agente en un modo: WHATSAPP (WhatsApp, SMS y correo), REDES (Instagram y Facebook) o LLAMADAS. key: treatment (value 'USTED' o 'TU'), emojis (value true/false), greeting (texto del saludo sugerido), extra (instrucciones solo de ese modo).",
    input_schema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: [...AGENT_MODES] },
        key: { type: "string", enum: ["treatment", "emojis", "greeting", "extra"] },
        value: { anyOf: [{ type: "string" }, { type: "boolean" }] },
      },
      required: ["mode", "key", "value"],
    },
  },
  {
    name: "set_agent_mode",
    description: "Enciende o apaga al agente: OFF (apagado), SUGGESTIVE (solo sugiere respuestas al equipo) o AUTO_PILOT (responde solo).",
    input_schema: { type: "object", properties: { value: { type: "string", enum: ["OFF", "SUGGESTIVE", "AUTO_PILOT"] } }, required: ["value"] },
  },
  {
    name: "set_active_channels",
    description: "Define por qué canales atiende el agente. Valores: WHATSAPP, INSTAGRAM, FACEBOOK, SMS. Reemplaza la lista completa.",
    input_schema: {
      type: "object",
      properties: { channels: { type: "array", items: { type: "string", enum: ["WHATSAPP", "INSTAGRAM", "FACEBOOK", "SMS"] } } },
      required: ["channels"],
    },
  },
  {
    name: "set_business_hours",
    description: "Horario en que el agente puede mandar seguimientos automáticos (fuera de él esperan a la próxima apertura). days: 0=domingo … 6=sábado. Horas en formato 24 h 'HH:MM'.",
    input_schema: {
      type: "object",
      properties: {
        enabled: { type: "boolean" },
        days: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 } },
        start: { type: "string" },
        end: { type: "string" },
      },
      required: ["enabled", "days", "start", "end"],
    },
  },
  {
    name: "set_followups",
    description: "Activa o desactiva los seguimientos automáticos cuando el cliente deja de responder.",
    input_schema: { type: "object", properties: { enabled: { type: "boolean" } }, required: ["enabled"] },
  },
  {
    name: "set_media",
    description: "Define si el agente interpreta imágenes, notas de voz y documentos que manda el cliente.",
    input_schema: {
      type: "object",
      properties: { images: { type: "boolean" }, voiceNotes: { type: "boolean" }, pdfs: { type: "boolean" } },
      required: ["images", "voiceNotes", "pdfs"],
    },
  },
  {
    name: "set_wait_seconds",
    description: "Cuántos segundos espera el agente antes de responder (para juntar varios mensajes seguidos). Entre 0 y 600.",
    input_schema: { type: "object", properties: { seconds: { type: "number" } }, required: ["seconds"] },
  },
  {
    name: "set_default_advisor",
    description: "Asesor responsable por defecto: a quien representa el agente cuando un contacto no tiene asesor asignado. Pasa el nombre del asesor tal como aparece en la lista, o null para ninguno.",
    input_schema: { type: "object", properties: { name: { type: ["string", "null"] } }, required: ["name"] },
  },
  {
    name: "undo_last_change",
    description: "Deshace el último cambio de configuración (el más reciente).",
    input_schema: { type: "object", properties: {} },
  },
];

function describeState(agent: { status: string; channels: string[]; profile: unknown; channelSettings: unknown; actions: string[]; respondToImages: boolean; respondToVoiceNotes: boolean; respondToPdfs: boolean; waitTimeValue: number; waitTimeUnit: string }, advisorName: string | null): string {
  const profile = resolveProfile(agent.profile);
  const general = resolveGeneralSettings(agent.channelSettings);
  const modes = AGENT_MODES.map((m) => {
    const c = resolveChannelSettings(agent.channelSettings, m);
    return `- ${MODE_LABEL[m]} (${m}): trato ${c.treatment === "USTED" ? "de usted" : "de tú"}, emojis ${c.emojis ? "sí" : "no"}${c.greeting ? `, saludo: "${c.greeting}"` : ""}${c.extra ? `, extra: "${c.extra}"` : ""}`;
  }).join("\n");
  return [
    `Estado: ${STATUS_LABEL_ES[agent.status as keyof typeof STATUS_LABEL_ES] ?? agent.status} · canales activos: ${agent.channels.join(", ") || "ninguno"}`,
    `Nombre: ${profile.agentName}`,
    `Negocio: ${profile.businessDescription || "(sin descripción)"}`,
    `Personalidad: ${profile.tone}`,
    `Objetivo: ${profile.goal}`,
    `Temas para conocer al cliente: ${profile.qualifyingTopics.join(" | ")}`,
    `Nunca debe: ${profile.neverDo.join(" | ")}`,
    `Pasa a su asesor cuando: ${profile.handoverRules}`,
    `Instrucciones adicionales: ${profile.extra || "(ninguna)"}`,
    modes,
    `Seguimientos automáticos: ${agent.actions.includes("AUTO_FOLLOWUP") ? "activados" : "desactivados"}; horario: ${general.businessHours.enabled ? `${general.businessHours.days.join(",")} de ${general.businessHours.start} a ${general.businessHours.end}` : "cualquier hora"}`,
    `Interpreta imágenes: ${agent.respondToImages ? "sí" : "no"}, notas de voz: ${agent.respondToVoiceNotes ? "sí" : "no"}, documentos: ${agent.respondToPdfs ? "sí" : "no"}; espera antes de responder: ${agent.waitTimeValue} ${agent.waitTimeUnit === "MINUTES" ? "min" : "s"}`,
    `Asesor por defecto: ${advisorName ?? "ninguno"}`,
  ].join("\n");
}

const CONFIGURATOR_SYSTEM = `Eres el configurador del agente de IA de una inmobiliaria. La persona que te habla NO es técnica: te dice en lenguaje natural cómo quiere que se comporte su agente y tú haces el cambio con tus herramientas.

CÓMO FUNCIONA EL AGENTE (para que lo expliques simple si preguntan)
- Es UN solo agente que atiende WhatsApp, redes sociales (Instagram y Facebook) y llamadas. Siempre sabe quién es el asesor del contacto y habla como su asistente.
- Recuerda lo conversado con cada cliente en todos los canales.
- Ya viene con todo lo técnico hecho (flujo de la conversación, agendar citas, seguimientos, pasar a una persona). Solo se personaliza: nombre, negocio, tono, objetivo, reglas y ajustes por canal.
- Los datos de propiedades, precios y planes de pago salen de la pestaña "Base de conocimiento": si la persona quiere que el agente sepa algo de una propiedad, díle que lo agregue ahí (tú no puedes editar esa base).

CÓMO ACTÚAS
- Si la petición es clara, haz el cambio de inmediato con la herramienta que corresponda (puedes usar varias) y luego confirma en 1 o 2 frases muy cortas qué quedó distinto. No repitas todo el texto que guardaste.
- Si es ambigua, haz UNA sola pregunta corta antes de cambiar nada.
- Redacta tú los textos que se guardan (tono, objetivo, reglas): claros, en español, en segunda persona del agente ("Eres cálida y…" para el tono; frases cortas para las listas). Respeta lo que la persona pidió y no agregues cosas que no pidió.
- Para agregar un elemento a una lista (por ejemplo "que nunca hable de política") conserva los elementos actuales y añade el nuevo; para quitar uno, devuelve la lista sin él.
- Si piden algo que el agente ya hace por defecto, díselo en una frase sin cambiar nada.
- Si piden algo que no se puede hacer desde aquí, explícalo simple y ofrece la alternativa más cercana.
- Nunca inventes datos del negocio (precios, direcciones, nombres de proyectos).
- Habla simple, cálido y corto. Nada de palabras técnicas (prompt, JSON, tool, API).

CONFIGURACIÓN ACTUAL
`;

async function configureWithAI__impl(rawMessages: ChatMsg[]): Promise<{ reply: string; changes: ChangeResult[] }> {
  const ctx = await requireAdminCtx();
  const workspaceId = ctx.workspace.id;
  const messages = (Array.isArray(rawMessages) ? rawMessages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") throw new UserError("Escribe lo que quieres cambiar.");
  // La API exige que el primer mensaje sea del usuario.
  while (messages.length && messages[0].role !== "user") messages.shift();

  const { client, usedSharedKey } = await anthropicFor(workspaceId);
  const agent = await ensureWorkspaceAgent(workspaceId);
  const members = await prisma.workspaceUser.findMany({
    where: { workspaceId, isActive: true },
    include: { user: { select: { id: true, name: true } } },
  });
  const advisorName = members.find((m) => m.userId === agent.defaultOwnerUserId)?.user.name ?? null;
  const system =
    CONFIGURATOR_SYSTEM + describeState(agent, advisorName) + `\n\nAsesores de la inmobiliaria: ${members.map((m) => m.user.name).join(", ") || "(ninguno)"}`;

  const changes: ChangeResult[] = [];
  const run = async (change: ConfigChange | { error: string }): Promise<string> => {
    if ("error" in change) return `Error: ${change.error}`;
    try {
      const res = await commitChange(workspaceId, change, "ai");
      changes.push(res);
      return `Aplicado: ${res.summary}`;
    } catch (e) {
      return `Error: ${e instanceof Error ? e.message : "no se pudo aplicar"}`;
    }
  };

  let loop;
  try {
    loop = await runToolCallingLoop({
      client,
      model: MODEL,
      system,
      tools: CONFIGURATOR_TOOLS,
      messages: messages as Anthropic.Messages.MessageParam[],
      maxIterations: 6,
      executeToolCall: async (block) => {
        const input = (block.input ?? {}) as Record<string, unknown>;
        switch (block.name) {
          case "update_profile":
            return { content: await run(parseChange({ kind: "profile", ...input })) };
          case "update_channel_setting":
            return { content: await run(parseChange({ kind: "channel", ...input })) };
          case "set_agent_mode":
            return { content: await run(parseChange({ kind: "status", value: input.value })) };
          case "set_active_channels":
            return { content: await run(parseChange({ kind: "channels", value: input.channels })) };
          case "set_business_hours":
            return { content: await run(parseChange({ kind: "businessHours", ...input })) };
          case "set_followups":
            return { content: await run(parseChange({ kind: "followups", enabled: input.enabled })) };
          case "set_media":
            return { content: await run(parseChange({ kind: "media", ...input })) };
          case "set_wait_seconds":
            return { content: await run(parseChange({ kind: "wait", seconds: input.seconds })) };
          case "set_default_advisor": {
            const wanted = typeof input.name === "string" ? input.name.trim().toLowerCase() : "";
            if (!wanted) return { content: await run({ kind: "advisor", userId: null, userName: null }) };
            const hit = members.find((m) => m.user.name.toLowerCase() === wanted) ?? members.find((m) => m.user.name.toLowerCase().includes(wanted));
            if (!hit) return { content: `Error: no hay ningún asesor llamado "${input.name}". Asesores: ${members.map((m) => m.user.name).join(", ")}` };
            return { content: await run({ kind: "advisor", userId: hit.userId, userName: hit.user.name }) };
          }
          case "undo_last_change": {
            const undone = await undoAgentChange__impl();
            return { content: undone ? `Deshecho: ${undone.summary}` : "No hay cambios para deshacer." };
          }
          default:
            return { content: "Herramienta desconocida." };
        }
      },
    });
  } catch (e) {
    if (e instanceof ToolLoopError) throw new UserError(e.message);
    throw e;
  }

  await logAiUsage({ workspaceId, agentId: agent.id, provider: "ANTHROPIC", model: MODEL, inputTokens: loop.totalInputTokens, outputTokens: loop.totalOutputTokens, usedSharedKey });
  return { reply: loop.finalText || (changes.length ? "Listo, ya hice el cambio." : "No entendí bien, ¿me lo puedes explicar de otra forma?"), changes };
}

// ── Probador ───────────────────────────────────────────────────────────────────────────────────
const TEST_NOTE = `MODO DE PRUEBA: el dueño de la inmobiliaria está probando cómo responderías. No tienes herramientas reales (agenda, envío de fotos, notas): si hay que proponer horarios, ofrece ejemplos razonables ("mañana a las 10:00 am o a las 3:00 pm") y, cuando acepte, di que quedó agendado. El contacto es una persona de prueba.`;

async function testAgentReply__impl(mode: AgentMode, rawMessages: ChatMsg[]): Promise<{ reply: string }> {
  const ctx = await requireAdminCtx();
  const workspaceId = ctx.workspace.id;
  if (!AGENT_MODES.includes(mode)) throw new UserError("Modo inválido.");
  const messages = (Array.isArray(rawMessages) ? rawMessages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-30)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== "user") throw new UserError("Escribe un mensaje como si fueras el cliente.");

  const { client, usedSharedKey } = await anthropicFor(workspaceId);
  const agent = await ensureWorkspaceAgent(workspaceId);
  const [knowledge, workspace, me] = await Promise.all([
    prisma.knowledgeBaseItem.findMany({ where: { knowledgeBase: { workspaceId } } }),
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
    prisma.user.findUnique({ where: { id: ctx.user.id }, select: { name: true } }),
  ]);
  const advisor = me?.name ?? null;
  const system = buildLayeredPrompt({
    agent: { personality: null, goal: null, additionalInfo: null, businessName: agent.businessName, actions: [], actionsConfig: {} },
    workspaceName: workspace?.name ?? "",
    knowledge,
    profile: resolveProfile(agent.profile),
    channel: resolveChannelSettings(agent.channelSettings, mode),
    mode,
    advisorName: advisor,
    contactContext: `DATOS DEL CONTACTO\n- Nombre: Cliente de prueba\n- Asesor asignado: ${advisor ?? "ninguno"}\n\n${TEST_NOTE}`,
  });

  const res = await client.messages.create({ model: MODEL, max_tokens: 600, system, messages: messages as Anthropic.Messages.MessageParam[] });
  const reply = res.content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  await logAiUsage({ workspaceId, agentId: agent.id, provider: "ANTHROPIC", model: MODEL, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, usedSharedKey });
  return { reply: reply || "…" };
}

// ── Envoltorios ────────────────────────────────────────────────────────────────────────────────
export async function applyAgentChange(...args: Parameters<typeof applyAgentChange__impl>) { return safeAction(() => applyAgentChange__impl(...args)); }
export async function undoAgentChange(...args: Parameters<typeof undoAgentChange__impl>) { return safeAction(() => undoAgentChange__impl(...args)); }
export async function configureWithAI(...args: Parameters<typeof configureWithAI__impl>) { return safeAction(() => configureWithAI__impl(...args)); }
export async function testAgentReply(...args: Parameters<typeof testAgentReply__impl>) { return safeAction(() => testAgentReply__impl(...args)); }
