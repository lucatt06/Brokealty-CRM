"use client";

import { useRef, useState } from "react";
import { Smile, Paperclip, FileText, Zap, Plus, Trash2, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { listQuickReplies, createQuickReply, deleteQuickReply, type QuickReplyItem } from "@/app/actions/quick-replies";

const EMOJIS = [
  "😀", "😊", "😉", "😍", "🤩", "😎", "🙏", "👍", "👌", "👏", "🙌", "💪",
  "🤝", "👋", "✅", "❌", "⭐", "🔥", "🎉", "❤️", "💙", "💯", "📞", "📅",
  "⏰", "📍", "🏠", "🏡", "🏢", "🏖️", "🔑", "🛏️", "🛁", "🚗", "💰", "💵",
  "📄", "📝", "📸", "✨", "😅", "🤔", "😢", "😃", "🙂", "😁", "🥳", "📲",
];

const btn = "p-1.5 text-muted-foreground/60 hover:text-foreground rounded-md hover:bg-muted transition-colors disabled:opacity-40";

/**
 * Herramientas del compositor: emoji, adjuntar foto/PDF, respuestas rápidas del equipo y sugerencia de Bro.
 * `{nombre}` en una respuesta rápida se reemplaza por el nombre del contacto.
 */
export function ComposerTools({ onInsert, onAttach, onSuggest, firstName, attachDisabled, uploading }: {
  onInsert: (text: string, replace?: boolean) => void;
  onAttach: (file: File) => void;
  onSuggest?: () => void;
  firstName?: string;
  attachDisabled?: boolean;
  uploading?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [replies, setReplies] = useState<QuickReplyItem[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");

  function openTemplates(open: boolean) {
    setTplOpen(open);
    if (open && replies === null) listQuickReplies().then(setReplies).catch(() => setReplies([]));
  }

  async function save() {
    setError("");
    const r = await createQuickReply(title, content);
    if (!r.ok) { setError(r.error); return; }
    setReplies((cur) => [...(cur ?? []), r.item]);
    setTitle(""); setContent(""); setAdding(false);
  }

  return (
    <>
      <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
        <PopoverTrigger asChild>
          <button type="button" title="Emoji" className={btn}><Smile className="h-4 w-4" /></button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-64 p-2">
          <div className="grid grid-cols-8 gap-0.5">
            {EMOJIS.map((e) => (
              <button key={e} type="button" onClick={() => { onInsert(e); setEmojiOpen(false); }}
                className="h-7 w-7 rounded hover:bg-muted text-lg leading-none">{e}</button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      <button type="button" title={attachDisabled ? "Los archivos solo se envían por WhatsApp" : "Adjuntar foto o PDF"} disabled={attachDisabled || uploading}
        onClick={() => fileRef.current?.click()} className={btn}>
        {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
      </button>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onAttach(f); e.target.value = ""; }} />

      <Popover open={tplOpen} onOpenChange={openTemplates}>
        <PopoverTrigger asChild>
          <button type="button" title="Respuestas rápidas" className={btn}><FileText className="h-4 w-4" /></button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-80 p-0">
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <p className="text-xs font-semibold">Respuestas rápidas</p>
            <button type="button" onClick={() => setAdding((v) => !v)} className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline">
              <Plus className="h-3 w-3" /> Nueva
            </button>
          </div>
          {adding && (
            <div className="space-y-1.5 border-b border-border p-3">
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nombre (ej. Saludo)"
                className="h-8 w-full rounded-md border border-border px-2 text-xs outline-none focus:border-primary" />
              <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={3} placeholder="Texto… usa {nombre} para el nombre del cliente"
                className="w-full resize-none rounded-md border border-border px-2 py-1.5 text-xs outline-none focus:border-primary" />
              {error && <p className="text-[11px] text-red-600">{error}</p>}
              <button type="button" onClick={() => void save()} className="h-7 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary/90">Guardar</button>
            </div>
          )}
          <div className="max-h-64 overflow-y-auto py-1">
            {replies === null && <p className="px-3 py-2 text-xs text-muted-foreground">Cargando…</p>}
            {replies?.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">No hay respuestas guardadas.</p>}
            {replies?.map((r) => (
              <div key={r.id} className="group flex items-start gap-1 px-1">
                <button type="button" className="flex-1 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                  onClick={() => { onInsert(r.content.replace(/\{nombre\}/g, firstName || ""), true); setTplOpen(false); }}>
                  <p className="text-xs font-medium">{r.title}</p>
                  <p className="line-clamp-2 text-[11px] text-muted-foreground">{r.content}</p>
                </button>
                <button type="button" title="Eliminar respuesta" className="mt-1.5 hidden rounded p-1 text-muted-foreground hover:text-red-600 group-hover:block"
                  onClick={() => { if (window.confirm(`¿Eliminar la respuesta "${r.title}"?`)) void deleteQuickReply(r.id).then(() => setReplies((cur) => (cur ?? []).filter((x) => x.id !== r.id))); }}>
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      {onSuggest && (
        <button type="button" title="Sugerencia de Bro" onClick={onSuggest} className={btn}><Zap className="h-4 w-4" /></button>
      )}
    </>
  );
}
