/**
 * Cambios de configuración del agente único. Los usan tanto los interruptores de la pantalla como el
 * configurador con IA, así que hay UN solo lugar que sabe validar y aplicar cada cambio.
 */
import {
  AGENT_MODES,
  LIST_FIELDS,
  MODE_LABEL,
  PROFILE_FIELDS,
  resolveChannelSettings,
  resolveGeneralSettings,
  resolveProfile,
  type AgentMode,
  type ProfileField,
} from "./profile";

type AgentStatus = "OFF" | "SUGGESTIVE" | "AUTO_PILOT";
type AgentChannelKey = "SMS" | "INSTAGRAM" | "FACEBOOK" | "WHATSAPP";
export const ACTIVE_CHANNELS: AgentChannelKey[] = ["WHATSAPP", "INSTAGRAM", "FACEBOOK", "SMS"];
const ACTIVE_CHANNEL_LABEL: Record<AgentChannelKey, string> = { WHATSAPP: "WhatsApp", INSTAGRAM: "Instagram", FACEBOOK: "Facebook", SMS: "SMS" };

export const STATUS_LABEL_ES: Record<AgentStatus, string> = { OFF: "apagado", SUGGESTIVE: "solo sugiere respuestas", AUTO_PILOT: "responde solo" };

export type ConfigChange =
  | { kind: "profile"; field: ProfileField; value: string | string[] }
  | { kind: "channel"; mode: AgentMode; key: "treatment" | "emojis" | "greeting" | "extra"; value: string | boolean }
  | { kind: "status"; value: AgentStatus }
  | { kind: "channels"; value: AgentChannelKey[] }
  | { kind: "businessHours"; enabled: boolean; days: number[]; start: string; end: string }
  | { kind: "followups"; enabled: boolean }
  | { kind: "media"; images: boolean; voiceNotes: boolean; pdfs: boolean }
  | { kind: "wait"; seconds: number }
  | { kind: "advisor"; userId: string | null; userName: string | null };

/** Foto de los campos que un cambio puede tocar: sirve para deshacer. */
export type AgentSnapshot = {
  status: AgentStatus;
  channels: string[];
  profile: unknown;
  channelSettings: unknown;
  actions: string[];
  actionsConfig: unknown;
  respondToImages: boolean;
  respondToVoiceNotes: boolean;
  respondToPdfs: boolean;
  waitTimeValue: number;
  waitTimeUnit: string;
  defaultOwnerUserId: string | null;
};

export const SNAPSHOT_SELECT = {
  status: true, channels: true, profile: true, channelSettings: true, actions: true, actionsConfig: true,
  respondToImages: true, respondToVoiceNotes: true, respondToPdfs: true, waitTimeValue: true, waitTimeUnit: true, defaultOwnerUserId: true,
} as const;

const DAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_TEXT = 4000;
const MAX_LIST_ITEMS = 30;

/** Resultado de aplicar un cambio: el parche para guardar y una frase corta para mostrarle al usuario. */
export type AppliedChange = { patch: Partial<AgentSnapshot>; summary: string };

function clip(s: string): string {
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

export function applyChange(current: AgentSnapshot, change: ConfigChange): AppliedChange | { error: string } {
  switch (change.kind) {
    case "profile": {
      if (!PROFILE_FIELDS.includes(change.field)) return { error: `Campo desconocido: ${String(change.field)}` };
      const isList = LIST_FIELDS.includes(change.field);
      let value: string | string[];
      if (isList) {
        const arr = Array.isArray(change.value) ? change.value : String(change.value).split("\n");
        value = arr.map((x) => String(x).trim()).filter(Boolean).slice(0, MAX_LIST_ITEMS).map((x) => x.slice(0, 300));
      } else {
        if (Array.isArray(change.value)) return { error: "Ese campo es un texto, no una lista." };
        value = String(change.value).trim().slice(0, MAX_TEXT);
        if (change.field === "agentName" && !value) return { error: "El nombre del agente no puede quedar vacío." };
      }
      const profile = { ...resolveProfile(current.profile), [change.field]: value };
      const labels: Record<ProfileField, string> = {
        agentName: "Nombre del agente", businessDescription: "Descripción del negocio", tone: "Personalidad y tono", goal: "Objetivo",
        qualifyingTopics: "Temas para conocer al cliente", neverDo: "Lo que nunca debe hacer", handoverRules: "Cuándo pasar a su asesor", extra: "Instrucciones adicionales",
      };
      const shown = Array.isArray(value) ? `${value.length} ${value.length === 1 ? "punto" : "puntos"}` : `"${clip(value)}"`;
      return { patch: { profile }, summary: `${labels[change.field]}: ${shown}` };
    }

    case "channel": {
      if (!AGENT_MODES.includes(change.mode)) return { error: "Modo desconocido." };
      const base = (current.channelSettings ?? {}) as Record<string, unknown>;
      const mode = resolveChannelSettings(base, change.mode);
      let next = mode;
      let summary: string;
      if (change.key === "treatment") {
        if (change.value !== "USTED" && change.value !== "TU") return { error: 'El trato debe ser "USTED" o "TU".' };
        next = { ...mode, treatment: change.value };
        summary = `${MODE_LABEL[change.mode]}: trata de ${change.value === "USTED" ? "usted" : "tú"}`;
      } else if (change.key === "emojis") {
        next = { ...mode, emojis: change.value === true };
        summary = `${MODE_LABEL[change.mode]}: emojis ${change.value === true ? "permitidos" : "desactivados"}`;
      } else if (change.key === "greeting" || change.key === "extra") {
        const text = String(change.value).trim().slice(0, MAX_TEXT);
        next = { ...mode, [change.key]: text };
        summary = `${MODE_LABEL[change.mode]}: ${change.key === "greeting" ? "saludo" : "instrucciones del canal"} "${clip(text)}"`;
      } else {
        return { error: "Ajuste de canal desconocido." };
      }
      return { patch: { channelSettings: { ...base, [change.mode]: next } }, summary };
    }

    case "status": {
      if (!["OFF", "SUGGESTIVE", "AUTO_PILOT"].includes(change.value)) return { error: "Modo desconocido." };
      return { patch: { status: change.value }, summary: `Agente: ${STATUS_LABEL_ES[change.value]}` };
    }

    case "channels": {
      const value = Array.from(new Set(change.value.filter((c) => ACTIVE_CHANNELS.includes(c))));
      return {
        patch: { channels: value },
        summary: value.length ? `Canales activos: ${value.map((c) => ACTIVE_CHANNEL_LABEL[c]).join(", ")}` : "Canales activos: ninguno",
      };
    }

    case "businessHours": {
      if (!HHMM.test(change.start) || !HHMM.test(change.end)) return { error: "Las horas deben tener formato HH:MM (24 horas)." };
      if (change.enabled && change.end <= change.start) return { error: "La hora de cierre debe ser mayor que la de apertura." };
      const days = Array.from(new Set(change.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort();
      if (change.enabled && !days.length) return { error: "Elige al menos un día." };
      const base = (current.channelSettings ?? {}) as Record<string, unknown>;
      const general = { ...resolveGeneralSettings(base), businessHours: { enabled: change.enabled, days: days.length ? days : [1, 2, 3, 4, 5], start: change.start, end: change.end } };
      return {
        patch: { channelSettings: { ...base, GENERAL: general } },
        summary: change.enabled
          ? `Seguimientos solo en horario: ${days.map((d) => DAY_NAMES[d].slice(0, 3)).join(", ")} de ${change.start} a ${change.end}`
          : "Seguimientos a cualquier hora",
      };
    }

    case "followups": {
      const actions = new Set(current.actions);
      if (change.enabled) actions.add("AUTO_FOLLOWUP");
      else actions.delete("AUTO_FOLLOWUP");
      return { patch: { actions: [...actions] }, summary: `Seguimientos automáticos: ${change.enabled ? "activados" : "desactivados"}` };
    }

    case "media": {
      return {
        patch: { respondToImages: change.images, respondToVoiceNotes: change.voiceNotes, respondToPdfs: change.pdfs },
        summary: `Responde a imágenes: ${change.images ? "sí" : "no"} · notas de voz: ${change.voiceNotes ? "sí" : "no"} · documentos: ${change.pdfs ? "sí" : "no"}`,
      };
    }

    case "wait": {
      const seconds = Math.round(change.seconds);
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 600) return { error: "La espera debe estar entre 0 y 600 segundos." };
      const minutes = seconds >= 60 && seconds % 60 === 0;
      return {
        patch: { waitTimeValue: minutes ? seconds / 60 : seconds, waitTimeUnit: minutes ? "MINUTES" : "SECONDS" },
        summary: `Espera antes de responder: ${minutes ? `${seconds / 60} min` : `${seconds} s`}`,
      };
    }

    case "advisor": {
      return {
        patch: { defaultOwnerUserId: change.userId },
        summary: change.userId ? `Responsable por defecto: ${change.userName ?? "asesor"}` : "Responsable por defecto: ninguno",
      };
    }
  }
}

/** Valida la entrada cruda de la IA/cliente y la convierte en un ConfigChange o un error legible. */
export function parseChange(raw: unknown): ConfigChange | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "Cambio inválido." };
  const r = raw as Record<string, unknown>;
  switch (r.kind) {
    case "profile":
      if (typeof r.field !== "string" || !PROFILE_FIELDS.includes(r.field as ProfileField)) return { error: "Campo de perfil inválido." };
      if (typeof r.value !== "string" && !Array.isArray(r.value)) return { error: "Valor inválido." };
      return { kind: "profile", field: r.field as ProfileField, value: r.value as string | string[] };
    case "channel":
      if (typeof r.mode !== "string" || !AGENT_MODES.includes(r.mode as AgentMode)) return { error: "Modo de canal inválido." };
      if (!["treatment", "emojis", "greeting", "extra"].includes(String(r.key))) return { error: "Ajuste de canal inválido." };
      if (typeof r.value !== "string" && typeof r.value !== "boolean") return { error: "Valor inválido." };
      return { kind: "channel", mode: r.mode as AgentMode, key: r.key as "treatment" | "emojis" | "greeting" | "extra", value: r.value };
    case "status":
      return { kind: "status", value: r.value as AgentStatus };
    case "channels":
      if (!Array.isArray(r.value)) return { error: "Lista de canales inválida." };
      return { kind: "channels", value: r.value as AgentChannelKey[] };
    case "businessHours":
      return {
        kind: "businessHours",
        enabled: r.enabled === true,
        days: Array.isArray(r.days) ? (r.days as number[]) : [],
        start: String(r.start ?? "08:00"),
        end: String(r.end ?? "19:00"),
      };
    case "followups":
      return { kind: "followups", enabled: r.enabled === true };
    case "media":
      return { kind: "media", images: r.images === true, voiceNotes: r.voiceNotes === true, pdfs: r.pdfs === true };
    case "wait":
      return { kind: "wait", seconds: Number(r.seconds) };
    case "advisor":
      return { kind: "advisor", userId: typeof r.userId === "string" ? r.userId : null, userName: typeof r.userName === "string" ? r.userName : null };
    default:
      return { error: "Tipo de cambio desconocido." };
  }
}

// ── Deshacer por rutas ─────────────────────────────────────────────────────────────────────────
// Guardar la foto completa de `profile`/`channelSettings` haría que deshacer un cambio viejo borrara los
// posteriores. Por eso solo se guardan las rutas que ese cambio tocó y su valor anterior.
export type PathBefore = { path: string[]; value: unknown; existed: boolean };
export const JSON_KEYS = ["profile", "channelSettings"] as const;
export type JsonKey = (typeof JSON_KEYS)[number];

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function diffPaths(before: unknown, after: unknown, prefix: string[] = []): PathBefore[] {
  const a = isPlain(before) ? before : {};
  const b = isPlain(after) ? after : {};
  const out: PathBefore[] = [];
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const av = a[key];
    const bv = b[key];
    if (isPlain(av) && isPlain(bv)) {
      out.push(...diffPaths(av, bv, [...prefix, key]));
    } else if (JSON.stringify(av) !== JSON.stringify(bv)) {
      out.push({ path: [...prefix, key], value: av, existed: key in a });
    }
  }
  return out;
}

export function restorePaths(current: unknown, entries: PathBefore[]): Record<string, unknown> {
  const root: Record<string, unknown> = isPlain(current) ? structuredClone(current) : {};
  for (const e of entries) {
    let node = root;
    for (const k of e.path.slice(0, -1)) {
      if (!isPlain(node[k])) node[k] = {};
      node = node[k] as Record<string, unknown>;
    }
    const last = e.path[e.path.length - 1];
    if (e.existed) node[last] = e.value;
    else delete node[last];
  }
  return root;
}
