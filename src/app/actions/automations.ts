"use server";

import { safeAction, UserError } from "@/lib/action-error";

import { AuthError, assertOwns, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import Anthropic from "@anthropic-ai/sdk";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getWorkspaceAiKey } from "@/lib/integrations/ai-keys";

const TRIGGERS = [
  "LEAD_CREATED", "LEAD_STAGE_CHANGED", "MESSAGE_RECEIVED", "APPOINTMENT_CREATED",
  "APPOINTMENT_REMINDER", "PROPERTY_SOLD", "TASK_DUE", "INACTIVITY",
] as const; // CUSTOM existe en el enum pero ningún evento lo dispara: no se ofrece.

const ACTION_TYPES = [
  "SEND_MESSAGE", "CREATE_TASK", "ADD_TAG", "CHANGE_STAGE", "ASSIGN_USER", "WAIT", "NOTIFY_TEAM",
  "AI_GENERATE_MESSAGE", "AI_AGENT_STEP",
] as const;

export type AutomationProposal = {
  name: string;
  description: string;
  trigger: (typeof TRIGGERS)[number];
  triggerConfig: Record<string, unknown>;
  actions: { type: (typeof ACTION_TYPES)[number]; config: Record<string, unknown> }[];
};

const PROPOSE_TOOL: Anthropic.Tool = {
  name: "propose_automation",
  description: "Propone una automatización estructurada a partir de la descripción en texto libre del usuario",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Nombre corto y claro de la automatización" },
      description: { type: "string", description: "Explicación en una frase de qué hace" },
      trigger: { type: "string", enum: [...TRIGGERS] },
      triggerConfig: {
        type: "object",
        description: "Parámetros del trigger. Ej: para INACTIVITY usar { \"days\": 3 }. Para LEAD_STAGE_CHANGED usar { \"toStage\": \"nombre\" }. Vacío si no aplica.",
      },
      actions: {
        type: "array",
        description: "Lista ordenada de acciones a ejecutar cuando dispare el trigger",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: [...ACTION_TYPES] },
            config: {
              type: "object",
              description:
                "Ej para SEND_MESSAGE: { \"channel\": \"WHATSAPP_PERSONAL\", \"content\": \"texto del mensaje\" }. " +
                "Para CREATE_TASK: { \"title\": \"...\", \"priority\": \"MEDIA\" }. Para ADD_TAG: { \"tag\": \"nombre\" }. " +
                "Para CHANGE_STAGE: { \"stage\": \"nombre\" }. Para WAIT: { \"hours\": 24 }. " +
                "Para AI_GENERATE_MESSAGE: { \"instruction\": \"escribe un mensaje personalizado pidiendo...\" } — la IA redacta el texto en el momento usando el contexto del lead, y lo envía. " +
                "Para AI_AGENT_STEP: { \"instruction\": \"...\", \"allowedActionKeys\": [\"create_task\", \"add_tag\"] } — la IA decide y ejecuta acciones por su cuenta, limitada a las acciones listadas en allowedActionKeys (usa las mismas keys en snake_case: create_task, add_tag, change_stage, assign_user, notify_team, remove_tag, create_note). Úsala con moderación, SOLO cuando el usuario pida explícitamente que la IA decida y actúe autónomamente — para la mayoría de los casos usa las acciones normales o AI_GENERATE_MESSAGE.",
            },
          },
          required: ["type", "config"],
        },
      },
    },
    required: ["name", "description", "trigger", "triggerConfig", "actions"],
  },
};

/** Etapas, usuarios y etiquetas reales del workspace, para que la IA no invente nombres ni ids. */
async function workspaceContextForBuilder(workspaceId: string) {
  const [stages, members, tags] = await Promise.all([
    prisma.pipelineStage.findMany({ where: { pipeline: { workspaceId } }, select: { name: true }, orderBy: { order: "asc" } }),
    prisma.workspaceUser.findMany({ where: { workspaceId, isActive: true }, select: { userId: true, user: { select: { name: true } } } }),
    prisma.tag.findMany({ where: { workspaceId }, select: { name: true }, take: 50 }),
  ]);
  const stageNames = Array.from(new Set(stages.map((s) => s.name)));
  return [
    `Etapas del pipeline (usa el nombre exacto en CHANGE_STAGE y en toStage): ${stageNames.join(", ") || "ninguna"}.`,
    `Usuarios del equipo (usa el id exacto en ASSIGN_USER como { "userId": "..." }): ${members.map((m) => `${m.user.name} = ${m.userId}`).join("; ") || "ninguno"}.`,
    `Etiquetas existentes (puedes crear nuevas): ${tags.map((t) => t.name).join(", ") || "ninguna"}.`,
  ].join("\n");
}

/** Revisa que la propuesta apunte a etapas y usuarios que existen; devuelve el problema o null. */
async function validateProposalAgainstWorkspace(workspaceId: string, proposal: AutomationProposal): Promise<string | null> {
  const stageNames = new Set(
    (await prisma.pipelineStage.findMany({ where: { pipeline: { workspaceId } }, select: { name: true } })).map((s) => s.name.toLowerCase())
  );
  const toStage = (proposal.triggerConfig ?? {}).toStage;
  if (proposal.trigger === "LEAD_STAGE_CHANGED" && typeof toStage === "string" && toStage && !stageNames.has(toStage.toLowerCase())) {
    return `La etapa "${toStage}" no existe en tu pipeline.`;
  }
  for (const a of proposal.actions) {
    const cfg = a.config ?? {};
    if (a.type === "CHANGE_STAGE" && !stageNames.has(String(cfg.stage ?? "").toLowerCase())) {
      return `La etapa "${String(cfg.stage ?? "")}" no existe en tu pipeline.`;
    }
    if (a.type === "ASSIGN_USER" && cfg.userId) {
      const member = await prisma.workspaceUser.count({ where: { workspaceId, userId: String(cfg.userId), isActive: true } });
      if (!member) return "El usuario a asignar no pertenece a este workspace.";
    }
    if (a.type === "SEND_MESSAGE" && !String(cfg.content ?? "").trim()) return "Falta el texto del mensaje a enviar.";
    if (a.type === "CREATE_TASK" && !String(cfg.title ?? "").trim()) return "Falta el título de la tarea a crear.";
  }
  return null;
}

async function proposeAutomationFromText__impl(workspaceId: string, text: string): Promise<
  { proposal: AutomationProposal; error?: undefined } | { proposal?: undefined; error: string }
> {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const trimmed = text.trim();
  if (!trimmed) return { error: "Describe qué quieres automatizar." };
  if (trimmed.length > 4000) return { error: "La descripción es demasiado larga." };

  const apiKey = (await getWorkspaceAiKey(workspaceId, "ANTHROPIC")) ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { error: "Configura una API key de Anthropic en Integraciones (o ANTHROPIC_API_KEY en .env.local)." };

  try {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: "claude-sonnet-5",
      max_tokens: 1024,
      system:
        "Eres el constructor de automatizaciones de un CRM para inmobiliarias. " +
        "Convierte la descripción en texto libre del usuario en una automatización estructurada usando SIEMPRE la tool propose_automation. " +
        "Si el usuario no especifica un canal de mensaje, usa WHATSAPP_PERSONAL. Sé conservador: solo incluye acciones que el usuario pidió explícita o implícitamente. " +
        "Escribe nombre, descripción y mensajes en español.\n\n" + (await workspaceContextForBuilder(workspaceId)),
      tools: [PROPOSE_TOOL],
      tool_choice: { type: "tool", name: "propose_automation" },
      messages: [{ role: "user", content: trimmed }],
    });

    const toolUse = response.content.find((b): b is Anthropic.Messages.ToolUseBlock => b.type === "tool_use");
    if (!toolUse) return { error: "No se pudo interpretar la automatización, intenta describirla de otra forma." };

    return { proposal: toolUse.input as AutomationProposal };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido";
    return { error: `No se pudo contactar al modelo: ${msg}` };
  }
}

async function createAutomationFromProposal__impl(workspaceId: string, proposal: AutomationProposal) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  if (!(TRIGGERS as readonly string[]).includes(proposal.trigger)) throw new AuthError("Disparador no válido.");
  if (!Array.isArray(proposal.actions) || proposal.actions.length === 0 || proposal.actions.length > 20) throw new AuthError("Acciones no válidas.");
  for (const a of proposal.actions) {
    if (!(ACTION_TYPES as readonly string[]).includes(a.type)) throw new AuthError("Tipo de acción no válido.");
  }
  const problem = await validateProposalAgainstWorkspace(workspaceId, proposal);
  if (problem) throw new UserError(problem);
  await prisma.automation.create({
    data: {
      workspaceId,
      name: proposal.name,
      description: proposal.description,
      isActive: true,
      trigger: proposal.trigger,
      triggerConfig: proposal.triggerConfig as Prisma.InputJsonValue,
      actions: {
        create: proposal.actions.map((a, i) => ({ order: i, type: a.type, config: a.config as Prisma.InputJsonValue })),
      },
    },
  });
  revalidatePath("/automatizaciones");
}

async function listAutomations__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const rows = await prisma.automation.findMany({
    where: { workspaceId },
    include: { actions: { orderBy: { order: "asc" } } },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((a) => ({ ...a, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString() }));
}

async function toggleAutomationActive__impl(id: string, isActive: boolean) {
  const ctx = await requireAdminCtx();
  await assertOwns("automation", id, ctx.workspace.id);
  await prisma.automation.update({ where: { id }, data: { isActive } });
  revalidatePath("/automatizaciones");
}

async function deleteAutomation__impl(id: string) {
  const ctx = await requireAdminCtx();
  await assertOwns("automation", id, ctx.workspace.id);
  await prisma.automation.delete({ where: { id } });
  revalidatePath("/automatizaciones");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function proposeAutomationFromText(...args: Parameters<typeof proposeAutomationFromText__impl>) { return safeAction(() => proposeAutomationFromText__impl(...args)); }
export async function createAutomationFromProposal(...args: Parameters<typeof createAutomationFromProposal__impl>) { return safeAction(() => createAutomationFromProposal__impl(...args)); }
export async function listAutomations(...args: Parameters<typeof listAutomations__impl>) { return safeAction(() => listAutomations__impl(...args)); }
export async function toggleAutomationActive(...args: Parameters<typeof toggleAutomationActive__impl>) { return safeAction(() => toggleAutomationActive__impl(...args)); }
export async function deleteAutomation(...args: Parameters<typeof deleteAutomation__impl>) { return safeAction(() => deleteAutomation__impl(...args)); }
