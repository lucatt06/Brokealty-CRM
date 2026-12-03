"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles, Send, CornerDownLeft, Check, Loader2, Layers } from "lucide-react";
import { askBro, getBroHistory, type BroEntry } from "@/app/actions/bro";
import { cn } from "@/lib/utils";

const SUGGESTIONS = [
  "Resúmeme a este cliente",
  "¿Cuál es el siguiente paso?",
  "Redáctale un seguimiento",
  "Busca propiedades que le encajen",
];

const GENERAL_SUGGESTIONS = [
  "¿Qué tengo pendiente hoy?",
  "¿Qué citas tengo esta semana?",
  "Muéstrame las tareas vencidas",
  "Busca a un cliente por nombre",
];

export function BroPanel({ leadId, conversationId, leadName, onUseDraft, onActed, fullPage, threadId: initialThreadId = null, onThread, seed }: {
  leadId: string | null; // null = charla general (página "Habla con Bro")
  conversationId: string | null;
  leadName?: string;
  onUseDraft?: (text: string) => void;
  onActed?: () => void;
  fullPage?: boolean;
  threadId?: string | null; // charla general: conversación del historial abierta (null = nueva)
  onThread?: (id: string) => void; // se avisa cuando el primer mensaje crea la conversación
  seed?: { id: number; text: string } | null; // pedido automático (p. ej. el botón "Sugerencia IA" del compositor)
}) {
  const threadRef = useRef<string | null>(initialThreadId);
  // La memoria vive en el servidor (una sesión por contacto y usuario); aquí solo se muestra.
  const [entries, setEntries] = useState<BroEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [queued, setQueued] = useState<string[]>([]); // mensajes enviados que esperan turno (el primero es el que Bro está atendiendo)
  const [compacting, setCompacting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const leadRef = useRef<string | null>(leadId);
  const queueRef = useRef<string[]>([]);
  const runningRef = useRef(false);
  const busy = queued.length > 0;

  useEffect(() => {
    leadRef.current = leadId;
    queueRef.current = []; runningRef.current = false;
    setEntries([]); setQueued([]); setCompacting(false); setError(null); setLoading(true);
    if (!leadId && !threadRef.current) { setLoading(false); return; } // charla general nueva: nada que cargar
    getBroHistory(leadId, threadRef.current)
      .then((r) => { if (leadRef.current === leadId && r.ok) setEntries(r.entries); })
      .catch(() => {})
      .finally(() => { if (leadRef.current === leadId) setLoading(false); });
  }, [leadId]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [entries, queued, compacting, loading]);

  // Mientras hay algo en vuelo, se pregunta si Bro está compactando para avisarlo en pantalla.
  useEffect(() => {
    if (!busy) { setCompacting(false); return; }
    const lead = leadId;
    const timer = setInterval(() => {
      fetch(`/api/bro/status?${new URLSearchParams({ ...(lead ? { leadId: lead } : {}), ...(threadRef.current ? { threadId: threadRef.current } : {}) })}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((s: { compacting?: boolean }) => { if (leadRef.current === lead) setCompacting(!!s.compacting); })
        .catch(() => {});
    }, 1200);
    return () => clearInterval(timer);
  }, [busy, leadId]);

  // Pedido automático: se envía una sola vez por cada seed nuevo, cuando ya cargó la historia.
  const seedDone = useRef<number | null>(null);
  useEffect(() => {
    if (!seed || loading || seedDone.current === seed.id) return;
    seedDone.current = seed.id;
    send(seed.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed?.id, loading]);

  // Con la charla en marcha el panel sube a la mitad de la altura de la pantalla.
  const expanded = entries.length > 0 || queued.length > 0;

  // Cola: si escribes mientras Bro responde (o compacta), tu mensaje espera y se envía en orden.
  async function drain() {
    if (runningRef.current) return;
    runningRef.current = true;
    const lead = leadId;
    try {
      while (queueRef.current.length && leadRef.current === lead) {
        const msg = queueRef.current[0];
        try {
          const r = await askBro(lead, conversationId, msg, threadRef.current);
          if (leadRef.current !== lead) return;
          if (r.ok) {
            setEntries(r.entries);
            if (r.threadId && r.threadId !== threadRef.current) { threadRef.current = r.threadId; onThread?.(r.threadId); }
            if (r.entries.at(-1)?.actions.length) onActed?.();
          } else {
            setError(r.error); setInput((cur) => cur || msg);
          }
        } catch {
          if (leadRef.current !== lead) return;
          setError("No pude conectar con Bro. Inténtalo de nuevo."); setInput((cur) => cur || msg);
        }
        queueRef.current.shift();
        setQueued([...queueRef.current]);
      }
    } finally {
      if (leadRef.current === lead) runningRef.current = false;
    }
  }

  function send(text: string) {
    const msg = text.trim();
    if (!msg) return;
    setInput(""); setError(null);
    queueRef.current.push(msg);
    setQueued([...queueRef.current]);
    void drain();
  }

  return (
    <div className="flex flex-col">
      <div
        className="overflow-y-auto px-3 py-2 space-y-2 transition-[height] duration-300 ease-out"
        // Antes del primer mensaje: compacto. Después: el compositor entero ocupa ~la mitad de la pantalla.
        style={fullPage ? { height: "calc(100vh - 170px)", minHeight: "320px" } : { height: expanded ? "calc(50vh - 120px)" : "7.5rem" }}
      >
        {loading && <div className="flex items-center gap-1.5 text-[12px] text-violet-600"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Recuperando tu charla con Bro…</div>}
        {!loading && !expanded && (
          <div className="py-1">
            <p className="text-[12px] text-muted-foreground mb-2">
              {leadId
                ? <>Soy <span className="font-semibold text-violet-700">Bro</span>. Ya conozco a <span className="font-medium text-foreground">{leadName}</span>: sus conversaciones, notas, tareas, citas y todo su historial. Pídeme lo que necesites.</>
                : <>Soy <span className="font-semibold text-violet-700">Bro</span>, tu asistente. Puedo ver tus tareas, citas y clientes, abrir la ficha de cualquiera, crear tareas y notas, agendar citas, buscar propiedades y redactar mensajes. Pídeme lo que necesites.</>}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(leadId ? SUGGESTIONS : GENERAL_SUGGESTIONS).map((s) => (
                <button key={s} onClick={() => send(s)} className="text-[11px] rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-violet-700 hover:bg-violet-100 transition-colors">{s}</button>
              ))}
            </div>
          </div>
        )}
        {entries.map((e) => e.role === "summary" ? (
          <details key={e.id} className="group my-1 text-[11px] text-muted-foreground">
            <summary className="flex cursor-pointer list-none items-center gap-2 select-none">
              <span className="h-px flex-1 bg-violet-200" />
              <span className="inline-flex items-center gap-1 text-violet-600"><Layers className="h-3 w-3" /> Conversación compactada · ver resumen</span>
              <span className="h-px flex-1 bg-violet-200" />
            </summary>
            <div className="mt-1.5 rounded-lg border border-violet-100 bg-violet-50/50 p-2 whitespace-pre-wrap text-[12px] text-foreground">{e.content}</div>
          </details>
        ) : (
          <div key={e.id} className={cn("flex", e.role === "user" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[88%] rounded-xl px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap",
              e.role === "user" ? "bg-violet-600 text-white" : "bg-violet-50 text-foreground border border-violet-100")}>
              {e.content}
              {e.actions.map((a, j) => (
                <div key={j} className="mt-1.5 flex items-start gap-1.5 text-[11px] text-emerald-700"><Check className="h-3 w-3 mt-0.5 shrink-0" />{a}</div>
              ))}
              {e.drafts.map((d, j) => (
                <div key={j} className="mt-2 rounded-lg border border-violet-200 bg-white p-2">
                  <p className="text-[12px] text-foreground whitespace-pre-wrap">{d}</p>
                  <button onClick={() => (onUseDraft ? onUseDraft(d) : void navigator.clipboard?.writeText(d))} className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 hover:text-violet-900">
                    <CornerDownLeft className="h-3 w-3" /> {onUseDraft ? "Usar como mensaje" : "Copiar borrador"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}
        {queued.map((q, i) => (
          <div key={i} className="flex flex-col items-end gap-0.5">
            <div className={cn("max-w-[88%] rounded-xl px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap bg-violet-600 text-white", i > 0 && "opacity-60")}>{q}</div>
            {i > 0 && <span className="text-[10px] text-muted-foreground">en cola</span>}
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-1.5 text-[12px] text-violet-600">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {compacting ? "Compactando la conversación para seguir… tu mensaje está en cola." : "Bro está pensando…"}
          </div>
        )}
        {error && <div className="rounded-xl px-3 py-2 text-[12px] bg-red-50 text-red-700 border border-red-200">{error}</div>}
        <div ref={endRef} />
      </div>
      <div className="flex items-end gap-2 px-3 pb-2 pt-1 border-t border-border/50">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
          placeholder={leadId ? `Pídele algo a Bro sobre ${leadName}…` : "Pídele algo a Bro…"}
          rows={2}
          className="flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground/50 py-1.5"
        />
        <button onClick={() => send(input)} disabled={!input.trim()}
          className="h-8 px-3 rounded-md bg-violet-600 text-white text-sm inline-flex items-center gap-1 hover:bg-violet-700 disabled:opacity-50 transition-colors">
          <Send className="h-3.5 w-3.5" /> Enviar
        </button>
      </div>
    </div>
  );
}

export const BroIcon = Sparkles;
