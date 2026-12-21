import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ensureBuiltInToolsFor } from "./builtin-tools";
import { DEFAULT_PROFILE, DEFAULT_GENERAL_SETTINGS } from "./profile";

type Unit = "Minutes" | "Hours" | "Days";
const step = (n: string, value: number, unit: Unit) => ({ id: `s-${n}`, value, unit, letAiSend: true, triggerWorkflow: false });

/** Configuración pre-hecha de las acciones del agente (punto de partida general; el usuario solo usa interruptores). */
export const DEFAULT_ACTIONS_CONFIG: Record<string, unknown> = {
  APPOINTMENT_BOOKING: { minNoticeHours: 1 },
  STOP_BOT: {
    scenarios: [
      {
        id: "no-interesado",
        name: "No está interesado",
        enabled: true,
        triggerCondition: "El contacto dice claramente que no le interesa, que ya no quiere información, o pide que no le escriban ni lo llamen más.",
        examplePhrases: ["no me interesa", "ya no quiero información", "no me escriban más", "borren mi número"],
        finalMessage: "Entendido, disculpe la molestia. Le deseo un excelente día.",
        tagIds: [],
        reactivateEnabled: false,
      },
    ],
  },
  HUMAN_HANDOVER: {
    scenarios: [
      {
        id: "queja-o-urgencia",
        name: "Queja, tema legal o urgencia",
        enabled: true,
        triggerCondition:
          "El contacto expresa una queja seria, molestia fuerte, un tema legal o de contratos, o insiste en hablar con una persona después de que ya se le ofreció coordinar con su asesor.",
        examplePhrases: ["quiero hablar con un humano ya", "voy a demandar", "esto es una estafa", "tengo un problema con mi contrato"],
        finalMessage: "Entiendo. Voy a avisarle de inmediato a su asesor para que le contacte personalmente.",
        tagIds: [],
        createTask: true,
        reactivateEnabled: false,
      },
    ],
  },
  AUTO_FOLLOWUP: {
    scenarios: [
      {
        id: "dejo-de-responder",
        name: "El contacto dejó de responder",
        enabled: true,
        followUps: [step("a1", 3, "Hours"), step("a2", 24, "Hours"), step("a3", 2, "Days"), step("a4", 2, "Days")],
      },
      {
        id: "esta-ocupado",
        name: "El contacto está ocupado",
        enabled: true,
        followUps: [step("b1", 2, "Hours"), step("b2", 24, "Hours"), step("b3", 2, "Days"), step("b4", 4, "Days")],
      },
      {
        id: "pidio-contacto",
        name: "El contacto pidió que lo contacten luego",
        enabled: true,
        followUps: [step("c1", 24, "Hours"), step("c2", 2, "Hours"), step("c3", 4, "Days")],
      },
    ],
  },
};

export const DEFAULT_ACTIONS = ["APPOINTMENT_BOOKING", "STOP_BOT", "HUMAN_HANDOVER", "AUTO_FOLLOWUP"];

/** Herramientas del Tool Kit que el agente único usa siempre (ya vienen implementadas en el backend). */
const DEFAULT_TOOL_KEYS = [
  "get_availability",
  "update_user_details",
  "create_note",
  "create_task",
  "search_inventory",
  "send_property_photos",
  "send_property_location",
  "remove_tag",
];

export type WorkspaceAgent = NonNullable<Awaited<ReturnType<typeof prisma.aIAgent.findFirst>>>;

/**
 * Garantiza que el workspace tenga SU agente único (isPrimary) con la configuración pre-hecha.
 * - Sin agentes: crea uno apagado, con todo configurado.
 * - Con agentes antiguos: el principal se "adopta" (sus instrucciones libres pasan a "instrucciones adicionales")
 *   y se completan solo las acciones/herramientas que falten, sin pisar lo que el usuario ya tenía.
 * Los demás agentes (si existían) no se borran; solo dejan de ser el principal.
 */
export async function ensureWorkspaceAgent(workspaceId: string): Promise<WorkspaceAgent> {
  await ensureBuiltInToolsFor(workspaceId);
  const tools = await prisma.agentTool.findMany({ where: { workspaceId, key: { in: DEFAULT_TOOL_KEYS } }, select: { id: true } });
  const toolIds = tools.map((t) => t.id);

  const existing = await prisma.aIAgent.findFirst({
    where: { workspaceId },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });

  if (!existing) {
    return prisma.aIAgent.create({
      data: {
        workspaceId,
        name: "Asistente",
        isPrimary: true,
        status: "OFF",
        channels: ["WHATSAPP", "INSTAGRAM", "FACEBOOK", "SMS"],
        waitTimeValue: 1,
        waitTimeUnit: "MINUTES",
        respondToImages: true,
        respondToVoiceNotes: true,
        respondToPdfs: true,
        actions: DEFAULT_ACTIONS,
        actionsConfig: DEFAULT_ACTIONS_CONFIG as Prisma.InputJsonValue,
        assignedToolIds: toolIds,
        profile: { ...DEFAULT_PROFILE } as unknown as Prisma.InputJsonValue,
        channelSettings: { GENERAL: DEFAULT_GENERAL_SETTINGS } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  const data: Prisma.AIAgentUpdateInput = {};
  if (!existing.isPrimary) data.isPrimary = true;
  // Las notas de voz siempre se entienden (no es una opción del usuario).
  if (!existing.respondToVoiceNotes) data.respondToVoiceNotes = true;

  const profile = (existing.profile ?? {}) as Record<string, unknown>;
  if (Object.keys(profile).length === 0) {
    const legacy = [existing.personality, existing.goal, existing.additionalInfo].filter((x): x is string => !!x?.trim()).join("\n\n");
    data.profile = { ...DEFAULT_PROFILE, extra: legacy } as unknown as Prisma.InputJsonValue;
  }

  const cfg = { ...((existing.actionsConfig ?? {}) as Record<string, unknown>) };
  const actions = [...existing.actions];
  let cfgChanged = false;
  for (const key of DEFAULT_ACTIONS) {
    if (!actions.includes(key)) {
      actions.push(key);
      cfgChanged = true;
    }
    if (cfg[key] === undefined) {
      cfg[key] = DEFAULT_ACTIONS_CONFIG[key];
      cfgChanged = true;
    }
  }
  if (cfgChanged) {
    data.actions = actions;
    data.actionsConfig = cfg as Prisma.InputJsonValue;
  }

  const missingTools = toolIds.filter((id) => !existing.assignedToolIds.includes(id));
  if (missingTools.length) data.assignedToolIds = [...existing.assignedToolIds, ...missingTools];

  const general = ((existing.channelSettings ?? {}) as Record<string, unknown>).GENERAL;
  if (!general) {
    data.channelSettings = { ...((existing.channelSettings ?? {}) as Record<string, unknown>), GENERAL: DEFAULT_GENERAL_SETTINGS } as unknown as Prisma.InputJsonValue;
  }

  if (Object.keys(data).length === 0) return existing;

  const updated = await prisma.aIAgent.update({ where: { id: existing.id }, data });
  if (!existing.isPrimary) {
    await prisma.aIAgent.updateMany({ where: { workspaceId, id: { not: existing.id }, isPrimary: true }, data: { isPrimary: false } });
  }
  return updated;
}
