"use server";

import { UserError, safeAction } from "@/lib/action-error";

import { AuthError, assertWorkspace, requireAdminCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { encrypt, decrypt, maskSecret } from "@/lib/crypto";
import { EVOLUTION_WEBHOOK_VERSION } from "@/lib/evolution/sync-webhooks";
import { createInstance, connectInstance, fetchConnectionState, deleteInstance, setInstanceWebhook } from "@/lib/evolution/client";

export type AiProvider = "OPENAI" | "ANTHROPIC";

type EvolutionConfig = { instanceName?: string; connected?: boolean; lastState?: string };
type AiKeyConfig = { encryptedKey?: string };
type ResendConfig = { encryptedKey?: string; fromEmail?: string };
type GoogleCalendarConfig = { email?: string };
type WhatsAppCloudConfig = { displayPhoneNumber?: string | null };

export type IntegrationSummary = {
  id: string;
  type: string;
  name: string;
  isActive: boolean;
  updatedAt: string;
  maskedValue: string | null;
  connected: boolean | null;
  instanceName: string | null;
  fromEmail: string | null;
  calendarEmail: string | null;
  whatsappCloudPhone: string | null;
};

async function listIntegrations__impl(workspaceId: string): Promise<IntegrationSummary[]> {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const rows = await prisma.integration.findMany({ where: { workspaceId } });
  return rows.map((r) => {
    let maskedValue: string | null = null;
    let connected: boolean | null = null;
    let instanceName: string | null = null;
    let fromEmail: string | null = null;
    let calendarEmail: string | null = null;
    let whatsappCloudPhone: string | null = null;

    if (r.type === "OPENAI" || r.type === "ANTHROPIC") {
      const config = r.config as AiKeyConfig;
      if (config.encryptedKey) {
        try { maskedValue = maskSecret(decrypt(config.encryptedKey)); } catch { maskedValue = "••••••••"; }
      }
    }
    if (r.type === "WHATSAPP_EVOLUTION") {
      const config = r.config as EvolutionConfig;
      connected = config.connected ?? false;
      instanceName = config.instanceName ?? null;
    }
    if (r.type === "RESEND") {
      const config = r.config as ResendConfig;
      fromEmail = config.fromEmail ?? null;
      if (config.encryptedKey) {
        try { maskedValue = maskSecret(decrypt(config.encryptedKey)); } catch { maskedValue = "••••••••"; }
      }
    }
    if (r.type === "GOOGLE_CALENDAR") {
      const config = r.config as GoogleCalendarConfig;
      calendarEmail = config.email ?? null;
      connected = r.isActive;
    }
    if (r.type === "WHATSAPP_CLOUD") {
      const config = r.config as WhatsAppCloudConfig;
      whatsappCloudPhone = config.displayPhoneNumber ?? null;
      connected = r.isActive;
    }

    return {
      id: r.id, type: r.type, name: r.name, isActive: r.isActive,
      updatedAt: r.updatedAt.toISOString(),
      maskedValue, connected, instanceName, fromEmail, calendarEmail, whatsappCloudPhone,
    };
  });
}

// ── API Keys de IA (multi-tenant: cada workspace paga sus propios tokens) ──

async function saveAiApiKey__impl(workspaceId: string, provider: AiProvider, apiKey: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  if (provider !== "OPENAI" && provider !== "ANTHROPIC") throw new AuthError("Proveedor no válido.");
  const trimmed = apiKey.trim();
  if (!trimmed) throw new UserError("La API key no puede estar vacía.");

  await prisma.integration.upsert({
    where: { workspaceId_type: { workspaceId, type: provider } },
    create: {
      workspaceId,
      type: provider,
      name: provider === "OPENAI" ? "OpenAI" : "Anthropic (Claude)",
      isActive: true,
      config: { encryptedKey: encrypt(trimmed) },
    },
    update: { isActive: true, config: { encryptedKey: encrypt(trimmed) } },
  });
  revalidatePath("/integraciones");
}

async function removeAiApiKey__impl(workspaceId: string, provider: AiProvider) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  if (provider !== "OPENAI" && provider !== "ANTHROPIC") throw new AuthError("Proveedor no válido.");
  await prisma.integration.deleteMany({ where: { workspaceId, type: provider } });
  revalidatePath("/integraciones");
}

// ── Email (Resend) ──────────────────────────────────────────────────────

async function saveResendConfig__impl(workspaceId: string, apiKey: string, fromEmail: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const trimmedKey = apiKey.trim();
  const trimmedFrom = fromEmail.trim();
  if (!trimmedKey) throw new UserError("La API key no puede estar vacía.");
  if (!trimmedFrom) throw new UserError("El correo remitente no puede estar vacío.");

  await prisma.integration.upsert({
    where: { workspaceId_type: { workspaceId, type: "RESEND" } },
    create: {
      workspaceId,
      type: "RESEND",
      name: "Email (Resend)",
      isActive: true,
      config: { encryptedKey: encrypt(trimmedKey), fromEmail: trimmedFrom },
    },
    update: { isActive: true, config: { encryptedKey: encrypt(trimmedKey), fromEmail: trimmedFrom } },
  });
  revalidatePath("/integraciones");
}

async function removeResendConfig__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  await prisma.integration.deleteMany({ where: { workspaceId, type: "RESEND" } });
  revalidatePath("/integraciones");
}

// ── Google Calendar ─────────────────────────────────────────────────────

async function removeGoogleCalendarConfig__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  await prisma.integration.deleteMany({ where: { workspaceId, type: "GOOGLE_CALENDAR" } });
  revalidatePath("/integraciones");
}

// ── WhatsApp (Evolution API) ────────────────────────────────────────────

async function connectWhatsAppEvolution__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId } });
  if (!workspace) throw new UserError("Workspace no encontrado.");

  const webhookBase = process.env.WEBHOOK_BASE_URL || process.env.APP_URL;
  if (!webhookBase) throw new UserError("WhatsApp todavía no está habilitado en este servidor (falta WEBHOOK_BASE_URL). Contacta al administrador de la plataforma.");
  if (!process.env.EVOLUTION_API_URL || !process.env.EVOLUTION_API_KEY || !process.env.EVOLUTION_WEBHOOK_SECRET) {
    throw new UserError("WhatsApp por QR todavía no está habilitado en este servidor (falta EVOLUTION_API_URL, EVOLUTION_API_KEY o EVOLUTION_WEBHOOK_SECRET). Contacta al administrador de la plataforma.");
  }
  const webhookUrl = `${webhookBase}/api/webhooks/evolution`;

  const existing = await prisma.integration.findFirst({ where: { workspaceId, type: "WHATSAPP_EVOLUTION" } });
  const existingConfig = existing?.config as EvolutionConfig | undefined;
  const instanceName = existingConfig?.instanceName ?? `${workspace.slug}-${workspace.id.slice(-6)}`;

  let qr: { base64?: string; pairingCode?: string | null };
  try {
    qr = existingConfig?.instanceName
      ? await connectInstance(instanceName).catch(() => createInstance(instanceName, webhookUrl))
      : await createInstance(instanceName, webhookUrl);
    // Reafirma el webhook (con su firma) también en instancias que ya existían.
    if (existingConfig?.instanceName) await setInstanceWebhook(instanceName, webhookUrl);
  } catch (e) {
    console.error("[evolution] no se pudo crear/conectar la instancia:", e);
    throw new UserError("No se pudo contactar el servidor de WhatsApp. Intenta de nuevo en unos minutos.");
  }

  await prisma.integration.upsert({
    where: { workspaceId_type: { workspaceId, type: "WHATSAPP_EVOLUTION" } },
    create: {
      workspaceId,
      type: "WHATSAPP_EVOLUTION",
      name: "WhatsApp (Evolution API)",
      isActive: false,
      config: { instanceName, connected: false, webhookVersion: EVOLUTION_WEBHOOK_VERSION },
      webhookUrl,
    },
    update: { webhookUrl },
  });

  revalidatePath("/integraciones");
  return { qrBase64: qr.base64 ?? null, pairingCode: qr.pairingCode ?? null };
}

async function getWhatsAppStatus__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const integration = await prisma.integration.findFirst({ where: { workspaceId, type: "WHATSAPP_EVOLUTION" } });
  if (!integration) return { connected: false, instanceName: null as string | null };

  const config = integration.config as EvolutionConfig;
  const instanceName = config.instanceName ?? null;
  if (!instanceName) return { connected: false, instanceName };

  try {
    const state = await fetchConnectionState(instanceName);
    const connected = state.instance.state === "open";
    if (connected !== config.connected) {
      await prisma.integration.update({
        where: { id: integration.id },
        data: { isActive: connected, config: { ...config, connected } },
      });
    }
    return { connected, instanceName };
  } catch {
    return { connected: false, instanceName };
  }
}

async function disconnectWhatsAppEvolution__impl(workspaceId: string) {
  const ctx = await requireAdminCtx();
  assertWorkspace(ctx, workspaceId);
  const integration = await prisma.integration.findFirst({ where: { workspaceId, type: "WHATSAPP_EVOLUTION" } });
  if (!integration) return;

  const config = integration.config as EvolutionConfig;
  if (config.instanceName) await deleteInstance(config.instanceName).catch(() => {});
  await prisma.integration.delete({ where: { id: integration.id } });
  revalidatePath("/integraciones");
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function listIntegrations(...args: Parameters<typeof listIntegrations__impl>) { return safeAction(() => listIntegrations__impl(...args)); }
export async function saveAiApiKey(...args: Parameters<typeof saveAiApiKey__impl>) { return safeAction(() => saveAiApiKey__impl(...args)); }
export async function removeAiApiKey(...args: Parameters<typeof removeAiApiKey__impl>) { return safeAction(() => removeAiApiKey__impl(...args)); }
export async function saveResendConfig(...args: Parameters<typeof saveResendConfig__impl>) { return safeAction(() => saveResendConfig__impl(...args)); }
export async function removeResendConfig(...args: Parameters<typeof removeResendConfig__impl>) { return safeAction(() => removeResendConfig__impl(...args)); }
export async function removeGoogleCalendarConfig(...args: Parameters<typeof removeGoogleCalendarConfig__impl>) { return safeAction(() => removeGoogleCalendarConfig__impl(...args)); }
export async function connectWhatsAppEvolution(...args: Parameters<typeof connectWhatsAppEvolution__impl>) { return safeAction(() => connectWhatsAppEvolution__impl(...args)); }
export async function getWhatsAppStatus(...args: Parameters<typeof getWhatsAppStatus__impl>) { return safeAction(() => getWhatsAppStatus__impl(...args)); }
export async function disconnectWhatsAppEvolution(...args: Parameters<typeof disconnectWhatsAppEvolution__impl>) { return safeAction(() => disconnectWhatsAppEvolution__impl(...args)); }
