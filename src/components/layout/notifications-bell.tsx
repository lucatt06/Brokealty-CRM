"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { listNotifications, markNotificationsRead, type NotificationItem } from "@/app/actions/notifications";
import { cn } from "@/lib/utils";

const ago = (iso: string) => {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "ahora";
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(iso).toLocaleDateString("es-DO", { day: "numeric", month: "short" });
};

/** Campana de notificaciones (Match Inverso, trámites, avisos del equipo…). Se actualiza al abrirla y al volver a la pestaña. */
export function NotificationsBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);

  const load = useCallback(() => {
    listNotifications().then((r) => { setItems(r.items); setUnread(r.unread); }).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const onFocus = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [load]);

  function openItem(n: NotificationItem) {
    if (!n.isRead) {
      void markNotificationsRead([n.id]);
      setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
      setUnread((u) => Math.max(0, u - 1));
    }
    if (n.link) { setOpen(false); router.push(n.link); }
  }

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) load(); }}>
      <PopoverTrigger asChild>
        <button type="button" title="Notificaciones" aria-label="Notificaciones"
          className="relative flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold text-white">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="right" className="w-80 p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <p className="text-sm font-semibold">Notificaciones</p>
          {unread > 0 && (
            <button type="button" onClick={() => { void markNotificationsRead(); setItems((c) => c.map((x) => ({ ...x, isRead: true }))); setUnread(0); }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline">
              <CheckCheck className="h-3 w-3" /> Marcar todas como leídas
            </button>
          )}
        </div>
        <ul className="max-h-96 overflow-y-auto">
          {items.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted-foreground">No tienes notificaciones.</li>}
          {items.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => openItem(n)}
                className={cn("flex w-full gap-2 border-b border-border/60 px-3 py-2.5 text-left hover:bg-muted/60", !n.isRead && "bg-blue-50/50")}>
                <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.isRead ? "bg-transparent" : "bg-primary")} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">{n.title}</span>
                  <span className="block text-[12px] text-muted-foreground">{n.body}</span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">{ago(n.createdAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
