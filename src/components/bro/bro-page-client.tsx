"use client";

import { useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { BroPanel } from "@/components/bro/bro-panel";
import { deleteBroThread, listBroThreads, type BroThreadItem } from "@/app/actions/bro";
import { cn } from "@/lib/utils";

const when = (iso: string) => {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0 && d.toDateString() === new Date().toDateString()) return "Hoy";
  if (days <= 1) return "Ayer";
  return d.toLocaleDateString("es-DO", { day: "numeric", month: "short" });
};

export function BroPageClient({ initialThreads }: { initialThreads: BroThreadItem[] }) {
  const [threads, setThreads] = useState(initialThreads);
  const [active, setActive] = useState<string | null>(null); // conversación abierta (null = nueva)
  const [panelKey, setPanelKey] = useState(0); // cambia solo al elegir/crear a mano, nunca cuando el primer mensaje crea el hilo
  const [error, setError] = useState<string | null>(null);

  const refresh = () => listBroThreads().then(setThreads).catch(() => {});
  const open = (id: string | null) => { setActive(id); setPanelKey((k) => k + 1); setError(null); };

  async function remove(t: BroThreadItem) {
    if (!window.confirm(`¿Eliminar la conversación "${t.title}"? Bro olvidará esta charla.`)) return;
    const r = await deleteBroThread(t.id).catch(() => ({ ok: false, error: "No se pudo eliminar." }));
    if (!r.ok) { setError(r.error ?? "No se pudo eliminar."); return; }
    setThreads((cur) => cur.filter((x) => x.id !== t.id));
    if (active === t.id) open(null);
  }

  return (
    <div className="flex h-[calc(100vh-2rem)] gap-4 p-4">
      <aside className="flex w-64 shrink-0 flex-col rounded-xl border border-gray-200 bg-white">
        <div className="p-2">
          <button onClick={() => open(null)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-700 transition-colors">
            <Plus className="h-4 w-4" /> Nueva conversación
          </button>
        </div>
        <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Historial</p>
        <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {threads.length === 0 && <li className="px-2 py-3 text-xs text-muted-foreground">Aquí aparecerán tus conversaciones con Bro.</li>}
          {threads.map((t) => (
            <li key={t.id} className="group relative">
              <button onClick={() => open(t.id)}
                className={cn("flex w-full flex-col rounded-md px-2.5 py-2 text-left transition-colors", active === t.id ? "bg-violet-50" : "hover:bg-muted")}>
                <span className="truncate pr-6 text-[13px] font-medium text-foreground">{t.title}</span>
                <span className="text-[10px] text-muted-foreground">{when(t.updatedAt)}</span>
              </button>
              <button onClick={() => void remove(t)} aria-label="Eliminar conversación"
                className="absolute right-1.5 top-2 hidden rounded p-1 text-muted-foreground hover:bg-red-50 hover:text-red-600 group-hover:block">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="border-t border-border px-3 py-2 text-[11px] text-red-600">{error}</p>}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600"><Sparkles className="h-4 w-4 text-white" /></div>
          <div>
            <h1 className="text-lg font-semibold leading-tight">Habla con Bro</h1>
            <p className="text-xs text-muted-foreground">Tu asistente de IA: conoce tu workspace y puede abrir la ficha de cualquier cliente.</p>
          </div>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white">
          <BroPanel key={panelKey} leadId={null} conversationId={null} fullPage threadId={active}
            onThread={(id) => { setActive(id); void refresh(); }} />
        </div>
      </div>
    </div>
  );
}
