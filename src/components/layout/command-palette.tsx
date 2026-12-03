"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, User, Building2, CornerDownLeft, Loader2, LayoutGrid } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { globalSearch, type SearchHit } from "@/app/actions/search";
import { cn } from "@/lib/utils";

type Item = { key: string; title: string; subtitle?: string; href: string; Icon: React.ElementType };

/** Buscador global (Ctrl+K / ⌘K): páginas del menú, contactos y propiedades. */
export function CommandPalette({ open, onOpenChange, pages }: {
  open: boolean; onOpenChange: (v: boolean) => void; pages: { label: string; href: string }[];
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const reqId = useRef(0);

  useEffect(() => { if (!open) { setQ(""); setHits([]); setActive(0); } }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits([]); setLoading(false); return; }
    const id = ++reqId.current;
    setLoading(true);
    const t = setTimeout(() => {
      globalSearch(term).then((r) => { if (id === reqId.current) setHits(r); }).catch(() => {}).finally(() => { if (id === reqId.current) setLoading(false); });
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const term = q.trim().toLowerCase();
  const items: Item[] = [
    ...pages.filter((p) => !term || p.label.toLowerCase().includes(term)).slice(0, term ? 5 : 8)
      .map((p) => ({ key: `page:${p.href}`, title: p.label, subtitle: "Ir a la página", href: p.href, Icon: LayoutGrid })),
    ...hits.map((h) => ({ key: `${h.kind}:${h.id}`, title: h.title, subtitle: h.subtitle, href: h.href, Icon: h.kind === "lead" ? User : Building2 })),
  ];

  function go(item: Item | undefined) {
    if (!item) return;
    onOpenChange(false);
    router.push(item.href);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Buscar</DialogTitle>
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              if (e.key === "Enter") { e.preventDefault(); go(items[active]); }
            }}
            placeholder="Busca un cliente, teléfono, propiedad o página…"
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </div>
        <ul className="max-h-80 overflow-y-auto p-1">
          {items.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">{term.length >= 2 && !loading ? "Sin resultados." : "Escribe al menos 2 letras."}</li>
          )}
          {items.map((it, i) => (
            <li key={it.key}>
              <button type="button" onMouseEnter={() => setActive(i)} onClick={() => go(it)}
                className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left", i === active ? "bg-muted" : "")}>
                <it.Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{it.title}</span>
                  {it.subtitle && <span className="block truncate text-[11px] text-muted-foreground">{it.subtitle}</span>}
                </span>
                {i === active && <CornerDownLeft className="h-3.5 w-3.5 text-muted-foreground" />}
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
