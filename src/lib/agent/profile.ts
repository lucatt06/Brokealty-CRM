/**
 * Agente único por workspace — modelo de configuración guiada.
 *
 * El usuario NO escribe un prompt: llena un perfil (quién es el agente, qué ofrece, tono, reglas) y ajusta
 * unos pocos valores por modo de canal. Todo lo técnico (formato por canal, flujo de conversación,
 * límites, herramientas) viene pre-hecho en `playbook.ts` y `defaults.ts`.
 */

export const AGENT_MODES = ["WHATSAPP", "REDES", "LLAMADAS"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export const MODE_LABEL: Record<AgentMode, string> = {
  WHATSAPP: "WhatsApp y mensajes",
  REDES: "Redes sociales",
  LLAMADAS: "Llamadas",
};

/** Canal de una conversación → modo del agente. SMS y email se tratan como mensajes de texto (WhatsApp). */
export function modeForChannel(channel: string): AgentMode {
  if (channel === "LLAMADA") return "LLAMADAS";
  if (channel === "INSTAGRAM" || channel === "FACEBOOK") return "REDES";
  return "WHATSAPP";
}

export const CHANNEL_LABEL_ES: Record<string, string> = {
  WHATSAPP: "WhatsApp",
  WHATSAPP_PERSONAL: "WhatsApp",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  SMS: "SMS",
  EMAIL: "correo",
  LLAMADA: "llamada",
  INTERNO: "nota interna",
};

export type AgentProfile = {
  /** Nombre con el que se presenta ("Laura"). */
  agentName: string;
  /** Qué vende/ofrece la inmobiliaria, en 1–3 frases. */
  businessDescription: string;
  /** Personalidad y forma de hablar, en texto libre y corto. */
  tone: string;
  /** Qué quiere lograr el agente con cada persona. */
  goal: string;
  /** Temas que el agente puede conversar para conocer al cliente (uno por turno, sin formulario). */
  qualifyingTopics: string[];
  /** Cosas que el agente nunca debe hacer o decir (reglas propias del negocio). */
  neverDo: string[];
  /** Cuándo debe pasar la conversación a su asesor. */
  handoverRules: string;
  /** Instrucciones adicionales libres (modo avanzado). */
  extra: string;
};

export const DEFAULT_PROFILE: AgentProfile = {
  agentName: "Sofía",
  businessDescription: "",
  tone: "Cálida, segura, profesional y empática. Persuasiva sin presionar. Nunca robótica ni vendedora agresiva.",
  goal: "Atender a quien pide información, entender lo que busca y llevarlo a una cita con su asesor (visita a la propiedad o videollamada).",
  qualifyingTopics: [
    "Si busca para vivir o como inversión",
    "Cuántas habitaciones y parqueos necesita",
    "Zona de preferencia",
    "Rango de presupuesto",
    "Para cuándo desea comprar",
    "Si compraría con fondos propios o necesitaría financiamiento",
    "Si la decisión la toma solo o la consulta con alguien más",
  ],
  neverDo: [
    "Inventar datos que no estén en la base de conocimiento",
    "Prometer descuentos, aprobar ofertas o garantizar financiamiento",
    "Decir si el precio es negociable",
    "Dar información legal o de impuestos",
  ],
  handoverRules:
    "Cuando el cliente quiera negociar, hacer una oferta, hablar con una persona, o haga una pregunta que solo su asesor pueda resolver.",
  extra: "",
};

export type ChannelSettings = {
  /** Cómo trata al cliente. */
  treatment: "USTED" | "TU";
  /** Si puede usar emojis (con moderación). */
  emojis: boolean;
  /** Mensaje de saludo/presentación sugerido para este canal (opcional). */
  greeting: string;
  /** Instrucciones extra solo para este canal. */
  extra: string;
};

export const DEFAULT_CHANNEL_SETTINGS: Record<AgentMode, ChannelSettings> = {
  WHATSAPP: { treatment: "USTED", emojis: false, greeting: "", extra: "" },
  REDES: { treatment: "TU", emojis: true, greeting: "", extra: "" },
  LLAMADAS: { treatment: "TU", emojis: false, greeting: "", extra: "" },
};

type Json = Record<string, unknown> | null | undefined;

function asString(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}
function asStringList(v: unknown, fallback: string[]): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : fallback;
}

/** Perfil guardado + valores por defecto para lo que falte. */
export function resolveProfile(raw: unknown): AgentProfile {
  const p = (raw ?? {}) as Json;
  const get = (k: keyof AgentProfile) => (p ? (p as Record<string, unknown>)[k] : undefined);
  return {
    agentName: asString(get("agentName"), DEFAULT_PROFILE.agentName).trim() || DEFAULT_PROFILE.agentName,
    businessDescription: asString(get("businessDescription"), DEFAULT_PROFILE.businessDescription),
    tone: asString(get("tone"), DEFAULT_PROFILE.tone),
    goal: asString(get("goal"), DEFAULT_PROFILE.goal),
    qualifyingTopics: asStringList(get("qualifyingTopics"), DEFAULT_PROFILE.qualifyingTopics),
    neverDo: asStringList(get("neverDo"), DEFAULT_PROFILE.neverDo),
    handoverRules: asString(get("handoverRules"), DEFAULT_PROFILE.handoverRules),
    extra: asString(get("extra"), DEFAULT_PROFILE.extra),
  };
}

export function resolveChannelSettings(raw: unknown, mode: AgentMode): ChannelSettings {
  const all = (raw ?? {}) as Record<string, Json>;
  const m = all[mode] ?? {};
  const d = DEFAULT_CHANNEL_SETTINGS[mode];
  return {
    treatment: m && (m as Record<string, unknown>).treatment === "TU" ? "TU" : m && (m as Record<string, unknown>).treatment === "USTED" ? "USTED" : d.treatment,
    emojis: typeof (m as Record<string, unknown> | null)?.emojis === "boolean" ? ((m as Record<string, unknown>).emojis as boolean) : d.emojis,
    greeting: asString((m as Record<string, unknown> | null)?.greeting, d.greeting),
    extra: asString((m as Record<string, unknown> | null)?.extra, d.extra),
  };
}

/** Campos del perfil que el configurador y la pantalla pueden editar. */
export const PROFILE_FIELDS = ["agentName", "businessDescription", "tone", "goal", "qualifyingTopics", "neverDo", "handoverRules", "extra"] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];
export const LIST_FIELDS: ProfileField[] = ["qualifyingTopics", "neverDo"];

// ── Ajustes generales (no dependen del canal) ──────────────────────────────────────────────────
export type BusinessHours = {
  /** Si está activo, los seguimientos automáticos solo salen dentro de este horario. */
  enabled: boolean;
  /** Días de la semana permitidos: 0 = domingo … 6 = sábado. */
  days: number[];
  /** "HH:MM" en la zona horaria del workspace. */
  start: string;
  end: string;
};

export type GeneralSettings = {
  businessHours: BusinessHours;
};

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  businessHours: { enabled: true, days: [1, 2, 3, 4, 5], start: "08:00", end: "19:00" },
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Los ajustes generales viven en `channelSettings.GENERAL` junto a los de cada modo. */
export function resolveGeneralSettings(raw: unknown): GeneralSettings {
  const all = (raw ?? {}) as Record<string, unknown>;
  const g = (all.GENERAL ?? {}) as Record<string, unknown>;
  const bh = (g.businessHours ?? {}) as Record<string, unknown>;
  const d = DEFAULT_GENERAL_SETTINGS.businessHours;
  const days = Array.isArray(bh.days) ? bh.days.filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6) : d.days;
  return {
    businessHours: {
      enabled: typeof bh.enabled === "boolean" ? bh.enabled : d.enabled,
      days: days.length ? days : d.days,
      start: typeof bh.start === "string" && HHMM.test(bh.start) ? bh.start : d.start,
      end: typeof bh.end === "string" && HHMM.test(bh.end) ? bh.end : d.end,
    },
  };
}
