"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Loader2, Pencil, Plus, Tag as TagIcon, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getLeadProfile, setLeadDnd, updateLeadProfile, type LeadProfile } from "@/app/actions/lead-profile";
import { addTagToLead, removeTagFromLead, updateLeadAssignee } from "@/app/actions/leads";
import { unwrap } from "@/lib/action-result";
import { DND_CHANNELS, DND_LABELS, type DndChannel } from "@/lib/leads/dnd";
import { LISTING_TYPE_LABELS, PROPERTY_TYPE_LABELS, desiredSummary } from "@/lib/properties/labels";
import { cn } from "@/lib/utils";

export const SOURCE_LABELS: Record<string, string> = {
  WHATSAPP: "WhatsApp", FACEBOOK: "Facebook", INSTAGRAM: "Instagram", TIKTOK: "TikTok", WEB: "Web",
  REFERIDO: "Referido", MANUAL: "Manual", LLAMADA: "Llamada", EMAIL: "Email", WALK_IN: "Walk-in",
};

const fmt = (n: number, cur: string) => `${cur === "USD" ? "US$" : "RD$"}${n.toLocaleString("es-DO")}`;
const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/**
 * Responsable, etiquetas, datos del contacto (editables) y "No molestar" de un lead.
 * Se carga solo con el id, así sirve igual en la ficha del lead y en Conversaciones.
 */
export function LeadProfilePanel({ leadId, workspaceId }: { leadId: string; workspaceId: string }) {
  const router = useRouter();
  const [p, setP] = useState<LeadProfile | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    getLeadProfile(leadId).then((r) => { setP(r); setLoadError(""); }).catch(() => setLoadError("No se pudo cargar el contacto."));
  }, [leadId]);
  useEffect(() => { setP(null); load(); }, [load]);

  async function run(fn: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    try { await fn(); load(); router.refresh(); }
    catch (e) { alert(errMsg(e, fallback)); }
    finally { setBusy(false); }
  }

  if (loadError) return <p className="px-4 py-3 text-xs text-red-600">{loadError}</p>;
  if (!p) return <p className="px-4 py-3 text-xs text-muted-foreground">Cargando…</p>;

  const hasBudget = p.budgetMin != null || p.budgetMax != null;
  const desired = desiredSummary(p);

  return (
    <div className="space-y-3 px-4 py-3 text-[12px]">
      {/* Responsable */}
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">Responsable</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button disabled={busy} aria-label="Cambiar responsable" className="flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted disabled:opacity-50">
              <User className="h-3 w-3" />{p.assignedUser?.name ?? "Sin asignar"}<ChevronDown className="h-3 w-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => void run(() => updateLeadAssignee(leadId, null), "No se pudo asignar.")}>Sin asignar</DropdownMenuItem>
            {p.users.map((u) => (
              <DropdownMenuItem key={u.id} onClick={() => void run(() => updateLeadAssignee(leadId, u.id), "No se pudo asignar.")}
                className={cn(p.assignedUser?.id === u.id && "font-semibold text-primary")}>{u.name}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Etiquetas */}
      <div className="flex items-start justify-between gap-2">
        <span className="mt-0.5 shrink-0 text-[11px] text-muted-foreground">Etiquetas</span>
        <div className="flex flex-wrap justify-end gap-1">
          {p.tags.map((t) => (
            <span key={t.id} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: t.color + "20", color: t.color }}>
              {t.name}
              <button aria-label={`Quitar etiqueta ${t.name}`} onClick={() => void run(() => removeTagFromLead(leadId, t.id), "No se pudo quitar la etiqueta.")} className="hover:opacity-60"><X className="h-2.5 w-2.5" /></button>
            </span>
          ))}
          <Popover>
            <PopoverTrigger asChild>
              <button className="flex items-center gap-1 text-[11px] text-primary hover:underline"><TagIcon className="h-3 w-3" />Agregar</button>
            </PopoverTrigger>
            <PopoverContent className="w-52 p-2" align="end">
              <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); const name = tagInput.trim(); if (!name) return; setTagInput(""); void run(() => addTagToLead(workspaceId, leadId, name), "No se pudo agregar la etiqueta."); }}>
                <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="Nombre de etiqueta…" autoFocus
                  className="flex-1 rounded-md border border-border px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary" />
                <Button type="submit" size="sm" disabled={!tagInput.trim() || busy} className="h-7 shrink-0 px-2 text-xs" aria-label="Agregar etiqueta"><Plus className="h-3 w-3" /></Button>
              </form>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Datos */}
      <div className="space-y-1.5 rounded-lg border border-border/70 p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Datos del contacto</span>
          <button onClick={() => setEditing(true)} className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"><Pencil className="h-3 w-3" />Editar</button>
        </div>
        <Row label="Teléfono" value={p.phone} />
        <Row label="Email" value={p.email ?? "—"} />
        <Row label="Fuente" value={SOURCE_LABELS[p.source] ?? p.source} />
        {desired && <Row label="Busca" value={desired} />}
        {hasBudget && <Row label="Presupuesto" value={`${p.budgetMin != null ? fmt(p.budgetMin, p.budgetCurrency) : "—"} – ${p.budgetMax != null ? fmt(p.budgetMax, p.budgetCurrency) : "—"}`} />}
        {p.notes && <Row label="Notas" value={p.notes} />}
      </div>

      {/* No molestar */}
      <div className="space-y-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">No molestar</span>
        {DND_CHANNELS.map((ch) => {
          const on = p.dndChannels.includes(ch);
          return (
            <div key={ch} className="flex items-center justify-between">
              <span>{DND_LABELS[ch]}</span>
              <button role="switch" aria-checked={on} aria-label={`No molestar por ${DND_LABELS[ch]}`} disabled={busy}
                onClick={() => void run(() => setLeadDnd(leadId, ch as DndChannel, !on).then(unwrap), "No se pudo cambiar.")}
                className={cn("relative h-5 w-9 rounded-full border transition-colors disabled:opacity-50", on ? "border-red-500 bg-red-500" : "border-border bg-muted")}>
                <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform", on ? "left-[18px]" : "left-0.5")} />
              </button>
            </div>
          );
        })}
        {p.dndChannels.length > 0 && <p className="text-[10px] text-red-600">No se enviarán mensajes por los canales marcados (ni manuales, ni automatizaciones, ni IA).</p>}
      </div>

      {busy && <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      <EditLeadDialog open={editing} onOpenChange={setEditing} profile={p} onSaved={() => { setEditing(false); load(); router.refresh(); }} />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
      <span className="break-words text-right text-[12px] font-medium">{value}</span>
    </div>
  );
}

const input = "h-8 w-full rounded-md border border-border bg-white px-2 text-sm outline-none focus:ring-1 focus:ring-primary";

function EditLeadDialog({ open, onOpenChange, profile, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; profile: LeadProfile; onSaved: () => void;
}) {
  const init = () => ({
    firstName: profile.firstName, lastName: profile.lastName ?? "", phone: profile.phone, email: profile.email ?? "",
    source: profile.source as string, notes: profile.notes ?? "",
    desiredPropertyType: (profile.desiredPropertyType ?? "") as string, desiredListingType: (profile.desiredListingType ?? "") as string,
    desiredCity: profile.desiredCity ?? "", desiredSector: profile.desiredSector ?? "",
    desiredBedrooms: profile.desiredBedrooms?.toString() ?? "", budgetMin: profile.budgetMin?.toString() ?? "",
    budgetMax: profile.budgetMax?.toString() ?? "", budgetCurrency: profile.budgetCurrency,
  });
  const [f, setF] = useState(init);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- se reinicia al abrir con los datos actuales
  useEffect(() => { if (open) { setF(init()); setError(""); } }, [open]);
  const set = (k: keyof ReturnType<typeof init>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError("");
    try { unwrap(await updateLeadProfile(profile.id, f)); onSaved(); }
    catch (err) { setError(errMsg(err, "No se pudo guardar.")); }
    finally { setSaving(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Editar contacto</DialogTitle></DialogHeader>
        <form onSubmit={save} className="grid grid-cols-2 gap-3 text-sm">
          <L label="Nombre *"><input className={input} value={f.firstName} onChange={set("firstName")} required /></L>
          <L label="Apellido"><input className={input} value={f.lastName} onChange={set("lastName")} /></L>
          <L label="Teléfono *"><input className={input} value={f.phone} onChange={set("phone")} required /></L>
          <L label="Email"><input className={input} type="email" value={f.email} onChange={set("email")} /></L>
          <L label="Fuente">
            <select className={input} value={f.source} onChange={set("source")}>
              {Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </L>
          <L label="Operación">
            <select className={input} value={f.desiredListingType} onChange={set("desiredListingType")}>
              <option value="">—</option>
              {Object.entries(LISTING_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </L>
          <L label="Tipo de propiedad">
            <select className={input} value={f.desiredPropertyType} onChange={set("desiredPropertyType")}>
              <option value="">—</option>
              {Object.entries(PROPERTY_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </L>
          <L label="Habitaciones"><input className={input} type="number" min={0} value={f.desiredBedrooms} onChange={set("desiredBedrooms")} /></L>
          <L label="Ciudad"><input className={input} value={f.desiredCity} onChange={set("desiredCity")} /></L>
          <L label="Sector"><input className={input} value={f.desiredSector} onChange={set("desiredSector")} /></L>
          <L label="Presupuesto mín."><input className={input} type="number" min={0} value={f.budgetMin} onChange={set("budgetMin")} /></L>
          <L label="Presupuesto máx.">
            <div className="flex gap-1">
              <input className={input} type="number" min={0} value={f.budgetMax} onChange={set("budgetMax")} />
              <select className={cn(input, "w-20")} value={f.budgetCurrency} onChange={set("budgetCurrency")} aria-label="Moneda"><option value="USD">USD</option><option value="DOP">DOP</option></select>
            </div>
          </L>
          <div className="col-span-2"><L label="Notas"><textarea className={cn(input, "h-16 py-1.5")} value={f.notes} onChange={set("notes")} /></L></div>
          {error && <p className="col-span-2 text-xs text-red-600">{error}</p>}
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" size="sm" disabled={saving}>{saving ? "Guardando…" : "Guardar"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="space-y-1"><span className="block text-[11px] font-medium text-muted-foreground">{label}</span>{children}</label>;
}
