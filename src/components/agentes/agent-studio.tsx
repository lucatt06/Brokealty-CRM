"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import {
  Sparkles, Send, Undo2, Check, RotateCcw, MessageCircle, AtSign, Phone, Bot, ChevronDown, Loader2, Info,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { unwrap } from "@/lib/action-result";
import {
  applyAgentChange, undoAgentChange, configureWithAI, testAgentReply,
  type ChangeResult, type ChatMsg,
} from "@/app/actions/agent-studio";
import {
  AGENT_MODES, MODE_LABEL, resolveChannelSettings, resolveGeneralSettings, resolveProfile, type AgentMode,
} from "@/lib/agent/profile";
import type { ConfigChange } from "@/lib/agent/config-changes";

// ── Tipos ─────────────────────────────────────────────────
export type StudioAgent = {
  id: string;
  status: "OFF" | "SUGGESTIVE" | "AUTO_PILOT";
  channels: string[];
  profile: unknown;
  channelSettings: unknown;
  actions: string[];
  respondToImages: boolean;
  respondToVoiceNotes: boolean;
  respondToPdfs: boolean;
  waitTimeValue: number;
  waitTimeUnit: string;
  defaultOwnerUserId: string | null;
  updatedAt: string;
};
export type StudioAdvisor = { id: string; name: string };

const MODE_ICON: Record<AgentMode, typeof MessageCircle> = { WHATSAPP: MessageCircle, REDES: AtSign, LLAMADAS: Phone };

const STATUS_OPTIONS = [
  { value: "OFF", label: "Apagado", hint: "No responde nada", dot: "bg-gray-400" },
  { value: "SUGGESTIVE", label: "Sugiere", hint: "Propone respuestas; tu equipo envía", dot: "bg-blue-500" },
  { value: "AUTO_PILOT", label: "Responde solo", hint: "Atiende sin intervención", dot: "bg-green-500" },
] as const;

const CHANNEL_OPTIONS = [
  { value: "WHATSAPP", label: "WhatsApp" },
  { value: "INSTAGRAM", label: "Instagram" },
  { value: "FACEBOOK", label: "Facebook" },
  { value: "SMS", label: "SMS" },
] as const;

const DAYS = [
  { n: 1, l: "L" }, { n: 2, l: "M" }, { n: 3, l: "X" }, { n: 4, l: "J" }, { n: 5, l: "V" }, { n: 6, l: "S" }, { n: 0, l: "D" },
];

const SUGGESTIONS = [
  "Cambia tu nombre a Laura",
  "Que en WhatsApp trate de usted y sin emojis",
  "Que nunca hable de descuentos",
  "Seguimientos solo de lunes a viernes de 9 a 6",
];

// ── Utilidades de UI ──────────────────────────────────────
function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50", checked ? "bg-primary" : "bg-gray-300")}
    >
      <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

function Card({ title, subtitle, children, className }: { title?: string; subtitle?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("bg-white border border-gray-200 rounded-xl", className)}>
      {title && (
        <div className="px-5 pt-4 pb-3 border-b border-gray-100">
          <h3 className="text-[14px] font-semibold text-gray-900">{title}</h3>
          {subtitle && <p className="text-[12px] text-gray-500 mt-0.5">{subtitle}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

function SettingRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-gray-100 last:border-0">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-gray-800">{label}</p>
        {hint && <p className="text-[11.5px] text-gray-500 mt-0.5">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const fieldCls = "w-full px-3 py-2 text-[13px] border border-gray-200 rounded-lg outline-none focus:ring-1 focus:ring-primary bg-white resize-none";

// ── Chat con burbujas (compartido por configurador y probador) ─────────────────────────────────
type Bubble = { role: "user" | "assistant"; content: string; changes?: ChangeResult[] };

function Bubbles({ items, pending, onUndo, undone }: { items: Bubble[]; pending: boolean; onUndo?: (id: string) => void; undone?: Set<string> }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [items, pending]);
  return (
    <div className="space-y-3">
      {items.map((m, i) => (
        <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
          <div className={cn("max-w-[88%] space-y-1.5")}>
            <div className={cn("px-3 py-2 rounded-2xl text-[13px] leading-snug whitespace-pre-wrap",
              m.role === "user" ? "bg-primary text-white rounded-br-sm" : "bg-gray-100 text-gray-800 rounded-bl-sm")}>
              {m.content}
            </div>
            {m.changes?.map((c) => (
              <div key={c.id} className="flex items-start gap-1.5 bg-green-50 border border-green-200 rounded-lg px-2.5 py-1.5 text-[12px] text-green-800">
                <Check className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span className={cn("flex-1", undone?.has(c.id) && "line-through opacity-60")}>{c.summary}</span>
                {onUndo && !undone?.has(c.id) && (
                  <button onClick={() => onUndo(c.id)} className="flex items-center gap-0.5 text-green-700 hover:text-green-900 font-medium shrink-0">
                    <Undo2 className="h-3 w-3" /> Deshacer
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
      {pending && (
        <div className="flex justify-start">
          <div className="bg-gray-100 rounded-2xl rounded-bl-sm px-3 py-2.5 flex gap-1">
            {[0, 1, 2].map((d) => (
              <motion.span key={d} className="h-1.5 w-1.5 rounded-full bg-gray-400" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1, repeat: Infinity, delay: d * 0.15 }} />
            ))}
          </div>
        </div>
      )}
      <div ref={endRef} />
    </div>
  );
}

function ChatInput({ onSend, disabled, placeholder }: { onSend: (t: string) => void; disabled: boolean; placeholder: string }) {
  const [text, setText] = useState("");
  function submit() {
    const t = text.trim();
    if (!t || disabled) return;
    setText("");
    onSend(t);
  }
  return (
    <div className="flex items-end gap-2 p-3 border-t border-gray-100">
      <textarea
        value={text} rows={1} placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
        className={cn(fieldCls, "max-h-28")}
      />
      <Button size="sm" onClick={submit} disabled={disabled || !text.trim()} className="h-9 w-9 p-0 shrink-0" aria-label="Enviar">
        <Send className="h-4 w-4" />
      </Button>
    </div>
  );
}

// ── Configurador con IA ───────────────────────────────────
function Configurator({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<Bubble[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undone, setUndone] = useState<Set<string>>(new Set());

  async function send(text: string) {
    const next: Bubble[] = [...items, { role: "user", content: text }];
    setItems(next);
    setPending(true);
    setError(null);
    try {
      const history: ChatMsg[] = next.map((m) => ({ role: m.role, content: m.content }));
      const res = unwrap(await configureWithAI(history));
      setItems([...next, { role: "assistant", content: res.reply, changes: res.changes }]);
      if (res.changes.length) onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar.");
    } finally {
      setPending(false);
    }
  }

  async function undo(id: string) {
    try {
      unwrap(await undoAgentChange(id));
      setUndone((s) => new Set(s).add(id));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo deshacer.");
    }
  }

  return (
    <Card className="flex flex-col h-full min-h-[420px]">
      <div className="px-5 pt-4 pb-3 border-b border-gray-100 flex items-center gap-2.5">
        <span className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><Sparkles className="h-4 w-4" /></span>
        <div>
          <h3 className="text-[14px] font-semibold text-gray-900">Configura tu agente con IA</h3>
          <p className="text-[12px] text-gray-500">Dime en tus palabras cómo quieres que sea y yo hago el cambio.</p>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {items.length === 0 ? (
          <div className="space-y-3">
            <p className="text-[13px] text-gray-600">Por ejemplo, puedes pedirme:</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)} disabled={pending}
                  className="text-[12px] px-3 py-1.5 rounded-full border border-gray-200 text-gray-700 hover:border-primary hover:text-primary transition-colors">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Bubbles items={items} pending={pending} onUndo={undo} undone={undone} />
        )}
        {error && <p className="mt-3 text-[12px] text-red-600">{error}</p>}
      </div>
      <ChatInput onSend={send} disabled={pending} placeholder="Ej: que sea más directa y menos formal…" />
    </Card>
  );
}

// ── Probador ──────────────────────────────────────────────
function Tester() {
  const [mode, setMode] = useState<AgentMode>("WHATSAPP");
  const [items, setItems] = useState<Bubble[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(text: string) {
    const next: Bubble[] = [...items, { role: "user", content: text }];
    setItems(next);
    setPending(true);
    setError(null);
    try {
      const res = unwrap(await testAgentReply(mode, next.map((m) => ({ role: m.role, content: m.content }))));
      setItems([...next, { role: "assistant", content: res.reply }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo probar.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="flex flex-col h-full min-h-[420px]">
      <div className="px-5 pt-4 pb-3 border-b border-gray-100">
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold text-gray-900">Pruébalo</h3>
          <button onClick={() => { setItems([]); setError(null); }} className="flex items-center gap-1 text-[12px] text-gray-500 hover:text-gray-800">
            <RotateCcw className="h-3 w-3" /> Reiniciar
          </button>
        </div>
        <div className="mt-2.5 grid grid-cols-3 gap-1 bg-gray-100 p-1 rounded-lg">
          {AGENT_MODES.map((m) => {
            const Icon = MODE_ICON[m];
            return (
              <button key={m} onClick={() => { setMode(m); setItems([]); setError(null); }}
                className={cn("flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[12px] font-medium transition-colors",
                  mode === m ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700")}>
                <Icon className="h-3.5 w-3.5" /> {m === "WHATSAPP" ? "WhatsApp" : m === "REDES" ? "Redes" : "Llamada"}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-gray-400">
            <Bot className="h-8 w-8" />
            <p className="text-[12.5px] max-w-[240px]">Escribe como si fueras un cliente y mira cómo respondería tu agente en {MODE_LABEL[mode].toLowerCase()}.</p>
          </div>
        ) : (
          <Bubbles items={items} pending={pending} />
        )}
        {error && <p className="mt-3 text-[12px] text-red-600">{error}</p>}
      </div>
      <ChatInput onSend={send} disabled={pending} placeholder={mode === "LLAMADAS" ? "Lo que diría el cliente por teléfono…" : "Escribe como el cliente…"} />
    </Card>
  );
}

// ── Formularios ───────────────────────────────────────────
function useChange(onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(change: ConfigChange) {
    setBusy(true);
    setError(null);
    try {
      unwrap(await applyAgentChange(change));
      onChanged();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error };
}

function ProfileForm({ agent, onChanged }: { agent: StudioAgent; onChanged: () => void }) {
  const initial = resolveProfile(agent.profile);
  const [form, setForm] = useState({
    agentName: initial.agentName,
    businessDescription: initial.businessDescription,
    tone: initial.tone,
    goal: initial.goal,
    qualifyingTopics: initial.qualifyingTopics.join("\n"),
    neverDo: initial.neverDo.join("\n"),
    handoverRules: initial.handoverRules,
    extra: initial.extra,
  });
  const { run, busy, error } = useChange(onChanged);
  const [saved, setSaved] = useState(false);

  async function save() {
    setSaved(false);
    const lists = new Set(["qualifyingTopics", "neverDo"]);
    let ok = true;
    for (const key of Object.keys(form) as (keyof typeof form)[]) {
      const original = Array.isArray(initial[key]) ? (initial[key] as string[]).join("\n") : (initial[key] as string);
      if (form[key] === original) continue;
      const value = lists.has(key) ? form[key].split("\n").map((s) => s.trim()).filter(Boolean) : form[key];
      ok = (await run({ kind: "profile", field: key, value })) && ok;
      if (!ok) break;
    }
    if (ok) setSaved(true);
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setSaved(false); setForm((f) => ({ ...f, [k]: e.target.value })); };
  const Label = ({ children, hint }: { children: React.ReactNode; hint?: string }) => (
    <div className="mb-1"><span className="text-[12px] font-semibold text-gray-700">{children}</span>{hint && <span className="text-[11.5px] text-gray-400"> · {hint}</span>}</div>
  );

  return (
    <div className="p-5 space-y-4">
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <Label>Nombre del agente</Label>
          <input value={form.agentName} onChange={set("agentName")} className={fieldCls} />
        </div>
        <div>
          <Label hint="qué vende o gestiona">Tu inmobiliaria</Label>
          <input value={form.businessDescription} onChange={set("businessDescription")} className={fieldCls} placeholder="Ej: Venta de apartamentos y villas en Punta Cana" />
        </div>
      </div>
      <div>
        <Label hint="cómo habla">Personalidad</Label>
        <textarea rows={2} value={form.tone} onChange={set("tone")} className={fieldCls} />
      </div>
      <div>
        <Label hint="qué quiere lograr con cada persona">Objetivo</Label>
        <textarea rows={2} value={form.goal} onChange={set("goal")} className={fieldCls} />
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <Label hint="uno por línea">Qué conversa para conocer al cliente</Label>
          <textarea rows={6} value={form.qualifyingTopics} onChange={set("qualifyingTopics")} className={fieldCls} />
        </div>
        <div>
          <Label hint="uno por línea">Lo que nunca debe hacer</Label>
          <textarea rows={6} value={form.neverDo} onChange={set("neverDo")} className={fieldCls} />
        </div>
      </div>
      <div>
        <Label hint="además de coordinar la cita">Cuándo avisa a su asesor</Label>
        <textarea rows={2} value={form.handoverRules} onChange={set("handoverRules")} className={fieldCls} />
      </div>
      <div>
        <Label hint="opcional">Instrucciones adicionales</Label>
        <textarea rows={3} value={form.extra} onChange={set("extra")} className={fieldCls} placeholder="Algo particular de tu negocio que el agente deba tener en cuenta" />
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={busy} className="text-[12px]">{busy ? "Guardando…" : "Guardar cambios"}</Button>
        {saved && <span className="text-[12px] text-green-600 flex items-center gap-1"><Check className="h-3.5 w-3.5" /> Guardado</span>}
        {error && <span className="text-[12px] text-red-600">{error}</span>}
      </div>
    </div>
  );
}

function ChannelCards({ agent, onChanged }: { agent: StudioAgent; onChanged: () => void }) {
  const { run, error } = useChange(onChanged);
  const [greeting, setGreeting] = useState<Record<string, string>>(
    Object.fromEntries(AGENT_MODES.map((m) => [m, resolveChannelSettings(agent.channelSettings, m).greeting]))
  );
  const [extra, setExtra] = useState<Record<string, string>>(
    Object.fromEntries(AGENT_MODES.map((m) => [m, resolveChannelSettings(agent.channelSettings, m).extra]))
  );
  const help: Record<AgentMode, string> = {
    WHATSAPP: "Conversaciones por WhatsApp, SMS y correo. Mensajes cortos, una pregunta a la vez.",
    REDES: "Mensajes directos de Instagram y Facebook. Suele continuar desde un comentario o anuncio.",
    LLAMADAS: "Conversación hablada. Frases cortas y naturales. (Llamadas telefónicas: próximamente.)",
  };

  return (
    <div className="p-5 grid lg:grid-cols-3 gap-4">
      {AGENT_MODES.map((m) => {
        const c = resolveChannelSettings(agent.channelSettings, m);
        const Icon = MODE_ICON[m];
        return (
          <div key={m} className="border border-gray-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <span className="h-7 w-7 rounded-lg bg-gray-100 text-gray-600 flex items-center justify-center"><Icon className="h-3.5 w-3.5" /></span>
              <h4 className="text-[13px] font-semibold text-gray-900">{MODE_LABEL[m]}</h4>
            </div>
            <p className="text-[11.5px] text-gray-500 leading-snug">{help[m]}</p>
            <div>
              <p className="text-[12px] font-semibold text-gray-700 mb-1">Trato al cliente</p>
              <div className="grid grid-cols-2 gap-1 bg-gray-100 p-1 rounded-lg">
                {(["USTED", "TU"] as const).map((t) => (
                  <button key={t} onClick={() => run({ kind: "channel", mode: m, key: "treatment", value: t })}
                    className={cn("py-1 rounded-md text-[12px] font-medium", c.treatment === t ? "bg-white text-gray-900 shadow-sm" : "text-gray-500")}>
                    {t === "USTED" ? "De usted" : "De tú"}
                  </button>
                ))}
              </div>
            </div>
            {m !== "LLAMADAS" && (
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-gray-700">Usar emojis</span>
                <Toggle checked={c.emojis} onChange={(v) => run({ kind: "channel", mode: m, key: "emojis", value: v })} />
              </div>
            )}
            <div>
              <p className="text-[12px] font-semibold text-gray-700 mb-1">Instrucciones solo para {MODE_LABEL[m].toLowerCase()}</p>
              <textarea rows={3} value={extra[m]} onChange={(e) => setExtra((s) => ({ ...s, [m]: e.target.value }))}
                onBlur={() => extra[m] !== c.extra && run({ kind: "channel", mode: m, key: "extra", value: extra[m] })}
                className={fieldCls} placeholder="Opcional" />
            </div>
            <div>
              <p className="text-[12px] font-semibold text-gray-700 mb-1">Saludo sugerido</p>
              <input value={greeting[m]} onChange={(e) => setGreeting((s) => ({ ...s, [m]: e.target.value }))}
                onBlur={() => greeting[m] !== c.greeting && run({ kind: "channel", mode: m, key: "greeting", value: greeting[m] })}
                className={fieldCls} placeholder="Opcional" />
            </div>
          </div>
        );
      })}
      {error && <p className="lg:col-span-3 text-[12px] text-red-600">{error}</p>}
    </div>
  );
}

function SettingsPanel({ agent, advisors, onChanged }: { agent: StudioAgent; advisors: StudioAdvisor[]; onChanged: () => void }) {
  const { run, busy, error } = useChange(onChanged);
  const bh = resolveGeneralSettings(agent.channelSettings).businessHours;
  const followups = agent.actions.includes("AUTO_FOLLOWUP");
  const waitSeconds = agent.waitTimeUnit === "MINUTES" ? agent.waitTimeValue * 60 : agent.waitTimeValue;
  const setHours = (patch: Partial<typeof bh>) => run({ kind: "businessHours", ...bh, ...patch });
  const media = { images: agent.respondToImages, voiceNotes: agent.respondToVoiceNotes, pdfs: agent.respondToPdfs };

  return (
    <div className="px-5 py-1">
      <SettingRow label="Seguimientos automáticos" hint="Si el cliente deja de responder, el agente le escribe de nuevo con tacto (hasta 4 veces).">
        <Toggle checked={followups} disabled={busy} onChange={(v) => run({ kind: "followups", enabled: v })} />
      </SettingRow>
      <SettingRow label="Solo enviar seguimientos en horario" hint="Fuera de este horario, el mensaje espera a la próxima apertura.">
        <Toggle checked={bh.enabled} disabled={busy} onChange={(v) => setHours({ enabled: v })} />
      </SettingRow>
      {bh.enabled && (
        <div className="py-3 border-b border-gray-100 flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex gap-1">
            {DAYS.map((d) => {
              const on = bh.days.includes(d.n);
              return (
                <button key={d.n} disabled={busy}
                  onClick={() => setHours({ days: on ? bh.days.filter((x) => x !== d.n) : [...bh.days, d.n] })}
                  className={cn("h-7 w-7 rounded-full text-[11px] font-semibold border transition-colors", on ? "bg-primary text-white border-primary" : "bg-white text-gray-500 border-gray-200")}>
                  {d.l}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 text-[12px] text-gray-600">
            de <input type="time" value={bh.start} onChange={(e) => e.target.value && setHours({ start: e.target.value })} className="border border-gray-200 rounded-md px-2 py-1 text-[12px]" />
            a <input type="time" value={bh.end} onChange={(e) => e.target.value && setHours({ end: e.target.value })} className="border border-gray-200 rounded-md px-2 py-1 text-[12px]" />
          </div>
        </div>
      )}
      <SettingRow label="Entiende fotos y documentos" hint="Si el cliente manda una imagen o un PDF, el agente lo revisa.">
        <Toggle checked={media.images && media.pdfs} disabled={busy} onChange={(v) => run({ kind: "media", ...media, images: v, pdfs: v })} />
      </SettingRow>
      <SettingRow label="Entiende notas de voz" hint="Escucha y responde a los audios del cliente.">
        <Toggle checked={media.voiceNotes} disabled={busy} onChange={(v) => run({ kind: "media", ...media, voiceNotes: v })} />
      </SettingRow>
      <SettingRow label="Espera antes de responder" hint="Junta varios mensajes seguidos del cliente en una sola respuesta.">
        <select value={waitSeconds} disabled={busy} onChange={(e) => run({ kind: "wait", seconds: Number(e.target.value) })}
          className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-[12px] bg-white">
          {[0, 10, 30, 60, 120].map((s) => <option key={s} value={s}>{s === 0 ? "Sin espera" : s < 60 ? `${s} segundos` : `${s / 60} min`}</option>)}
          {![0, 10, 30, 60, 120].includes(waitSeconds) && <option value={waitSeconds}>{waitSeconds} segundos</option>}
        </select>
      </SettingRow>
      <SettingRow label="Asesor por defecto" hint="Si un contacto no tiene asesor asignado, el agente actúa como asistente de esta persona.">
        <select value={agent.defaultOwnerUserId ?? ""} disabled={busy}
          onChange={(e) => run({ kind: "advisor", userId: e.target.value || null, userName: advisors.find((a) => a.id === e.target.value)?.name ?? null })}
          className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-[12px] bg-white max-w-[200px]">
          <option value="">Ninguno</option>
          {advisors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </SettingRow>
      {error && <p className="py-2 text-[12px] text-red-600">{error}</p>}
    </div>
  );
}

function Section({ title, subtitle, defaultOpen = false, children }: { title: string; subtitle: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between px-5 py-4 text-left">
        <div>
          <h3 className="text-[14px] font-semibold text-gray-900">{title}</h3>
          <p className="text-[12px] text-gray-500 mt-0.5">{subtitle}</p>
        </div>
        <ChevronDown className={cn("h-4 w-4 text-gray-400 transition-transform", open && "rotate-180")} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden border-t border-gray-100">
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
}

// ── Pestaña "Agente": estado, configurador y probador ─────
export function AgentStudio({ agent, advisorExample }: { agent: StudioAgent; advisorExample: string | null }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const { run, busy, error } = useChange(refresh);
  const profile = resolveProfile(agent.profile);
  const [undoing, setUndoing] = useState(false);

  async function undoLast() {
    setUndoing(true);
    try { unwrap(await undoAgentChange()); refresh(); } finally { setUndoing(false); }
  }

  const statusIdx = STATUS_OPTIONS.findIndex((s) => s.value === agent.status);

  return (
    <div className="p-6 space-y-3">
      <div className="grid lg:grid-cols-[1fr_420px] gap-5 lg:h-[calc(100vh-215px)] lg:min-h-[640px]">
        {/* Columna izquierda: estado + configurador */}
        <div className="flex flex-col gap-5 min-h-0">
          <Card className="p-5 shrink-0">
            <div className="flex flex-wrap items-start justify-between gap-5">
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                <span className="h-11 w-11 shrink-0 rounded-full bg-primary/10 text-primary flex items-center justify-center text-[17px] font-bold">
                  {profile.agentName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <h2 className="text-[17px] font-bold text-gray-900">{profile.agentName}</h2>
                  <p className="text-[12.5px] text-gray-500 max-w-[520px]">
                    Un solo agente para WhatsApp, redes y llamadas. Siempre sabe quién es el asesor de cada contacto{advisorExample ? ` (por ejemplo, ${advisorExample})` : ""} y recuerda lo que hablaron por cualquier canal.
                  </p>
                </div>
              </div>
              <div className="flex flex-col gap-1.5 items-end shrink-0">
                <div className="grid grid-cols-3 gap-1 bg-gray-100 p-1 rounded-lg">
                  {STATUS_OPTIONS.map((s) => (
                    <button key={s.value} disabled={busy} onClick={() => run({ kind: "status", value: s.value })}
                      className={cn("flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap",
                        agent.status === s.value ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700")}>
                      <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} /> {s.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11.5px] text-gray-500">{STATUS_OPTIONS[statusIdx]?.hint}</p>
              </div>
            </div>
            <div className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-semibold text-gray-700 mr-1">Atiende por</span>
              {CHANNEL_OPTIONS.map((c) => {
                const on = agent.channels.includes(c.value);
                return (
                  <button key={c.value} disabled={busy}
                    onClick={() => run({ kind: "channels", value: (on ? agent.channels.filter((x) => x !== c.value) : [...agent.channels, c.value]) as never })}
                    className={cn("flex items-center gap-1 text-[12px] px-3 py-1 rounded-full border transition-colors",
                      on ? "bg-primary/10 border-primary/30 text-primary font-medium" : "bg-white border-gray-200 text-gray-500 hover:border-gray-300")}>
                    {on && <Check className="h-3 w-3" />} {c.label}
                  </button>
                );
              })}
              <span className="flex items-center gap-1 text-[11.5px] text-gray-400 ml-2"><Phone className="h-3 w-3" /> Llamadas: próximamente</span>
            </div>
            {error && <p className="mt-2 text-[12px] text-red-600">{error}</p>}
            {agent.status === "OFF" && (
              <div className="mt-3 flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-[12px] text-amber-800">
                <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" /> El agente está apagado: no responde ningún mensaje. Pruébalo a la derecha y, cuando estés conforme, elige “Responde solo”.
              </div>
            )}
          </Card>
          <div className="flex-1 min-h-[420px] lg:min-h-0">
            <Configurator onChanged={refresh} />
          </div>
        </div>

        {/* Columna derecha: probador de arriba a abajo */}
        <div className="min-h-[520px] lg:min-h-0">
          <Tester />
        </div>
      </div>
      <div className="flex justify-end">
        <button onClick={undoLast} disabled={undoing} className="flex items-center gap-1 text-[12px] text-gray-500 hover:text-gray-800">
          {undoing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />} Deshacer el último cambio
        </button>
      </div>
    </div>
  );
}

// ── Pestaña "Configuración": perfil, canales y ajustes ────
export function AgentSettings({ agent, advisors }: { agent: StudioAgent; advisors: StudioAdvisor[] }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  return (
    <div className="p-6 space-y-4">
      <Section title="Perfil del agente" subtitle="Quién es, qué ofrece y cómo se comporta con tus clientes." defaultOpen>
        <ProfileForm agent={agent} onChanged={refresh} />
      </Section>
      <Section title="Cómo habla en cada canal" subtitle="El trato, los emojis y las instrucciones propias de WhatsApp, redes y llamadas.">
        <ChannelCards agent={agent} onChanged={refresh} />
      </Section>
      <Section title="Ajustes" subtitle="Seguimientos, horarios y lo que el agente puede entender.">
        <SettingsPanel agent={agent} advisors={advisors} onChanged={refresh} />
      </Section>
    </div>
  );
}
