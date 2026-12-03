"use client";

import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Megaphone, Plus, MessageCircle, MessageSquare, Camera, Mail, Pause, Play, Ban, Trash2, Users, Send, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useRouter } from "next/navigation";
import {
  createCampaign, updateCampaign, setCampaignStatus, deleteCampaign, sendCampaignNow, previewCampaignAudience,
  type CampaignChannel,
} from "@/app/actions/campaigns";
import { ModalShell, FieldLabel } from "@/components/agentes/action-modals";
import { unwrap } from "@/lib/action-result";

type Audience = { tagIds?: string[]; stageNames?: string[] };
type Campaign = {
  id: string; name: string; type: string; status: string; channel: string;
  subject: string | null; content: string; audience: Audience;
  scheduledAt: string | null; sentAt: string | null;
  totalSent: number; delivered: number; failed: number; replied: number;
  createdAt: string;
};
type TagOption = { id: string; name: string };

const STATUS_META: Record<string, { label: string; className: string }> = {
  BORRADOR: { label: "Borrador", className: "bg-gray-100 text-gray-600" },
  PROGRAMADA: { label: "Programada", className: "bg-blue-100 text-blue-700" },
  ENVIANDO: { label: "Enviando", className: "bg-amber-100 text-amber-700" },
  COMPLETADA: { label: "Completada", className: "bg-green-100 text-green-700" },
  PAUSADA: { label: "Pausada", className: "bg-gray-100 text-gray-500" },
  CANCELADA: { label: "Cancelada", className: "bg-red-100 text-red-600" },
};
const CHANNEL_META: Record<string, { label: string; Icon: React.ElementType; color: string }> = {
  WHATSAPP: { label: "WhatsApp oficial", Icon: MessageCircle, color: "#25D366" },
  WHATSAPP_PERSONAL: { label: "WhatsApp", Icon: MessageCircle, color: "#25D366" },
  FACEBOOK: { label: "Facebook", Icon: MessageSquare, color: "#1877F2" },
  INSTAGRAM: { label: "Instagram", Icon: Camera, color: "#E1306C" },
  SMS: { label: "SMS", Icon: MessageSquare, color: "#f97316" },
  EMAIL: { label: "Email", Icon: Mail, color: "#6b7280" },
};

function errorMessage(e: unknown, fallback: string) {
  return e instanceof Error && e.message ? e.message : fallback;
}

function describeAudience(a: Audience, tags: TagOption[]) {
  const parts: string[] = [];
  if (a.tagIds?.length) parts.push("etiquetas: " + a.tagIds.map((id) => tags.find((t) => t.id === id)?.name ?? "—").join(", "));
  if (a.stageNames?.length) parts.push("etapas: " + a.stageNames.join(", "));
  return parts.length ? parts.join(" · ") : "Todos los leads activos";
}

export function CampanasClient({ workspaceId, campaigns, leadCount, tags, stageNames }: {
  workspaceId: string; campaigns: Campaign[]; leadCount: number; tags: TagOption[]; stageNames: string[];
}) {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function run(id: string, fn: () => Promise<unknown>, fallback: string) {
    setBusyId(id);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      alert(errorMessage(e, fallback));
    } finally {
      setBusyId(null);
    }
  }
  const handlePause = (id: string) => run(id, async () => unwrap(await setCampaignStatus(id, "PAUSADA")), "No se pudo pausar la campaña.");
  const handleResume = (id: string) => run(id, async () => unwrap(await setCampaignStatus(id, "PROGRAMADA")), "No se pudo reanudar la campaña.");
  const handleSendNow = (c: Campaign) => {
    if (!confirm(`¿Enviar "${c.name}" ahora? Se enviará a los contactos de la audiencia que aún no la recibieron.`)) return;
    return run(c.id, async () => unwrap(await sendCampaignNow(c.id)), "No se pudo enviar la campaña.");
  };
  const handleCancel = (id: string) => {
    if (!confirm("¿Cancelar esta campaña? No se enviará a nadie más.")) return;
    return run(id, async () => unwrap(await setCampaignStatus(id, "CANCELADA")), "No se pudo cancelar la campaña.");
  };
  const handleDelete = (id: string) => {
    if (!confirm("¿Eliminar esta campaña? Esta acción no se puede deshacer.")) return;
    return run(id, async () => unwrap(await deleteCampaign(id)), "No se pudo eliminar la campaña.");
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F5F5F5] p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Campañas</h1>
            <p className="text-sm text-muted-foreground mt-0.5">Mensajería masiva a tus leads — {leadCount} activos en tu base.</p>
          </div>
          <button onClick={() => { setEditing(null); setModalOpen(true); }}
            className="flex items-center gap-1.5 text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3.5 py-2 transition-colors">
            <Plus className="h-4 w-4" /> Nueva campaña
          </button>
        </div>

        {campaigns.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-xl p-12 flex flex-col items-center text-center gap-2">
            <Megaphone className="h-10 w-10 text-gray-300" />
            <p className="text-[14px] font-semibold text-gray-700">Aún no tienes campañas</p>
            <p className="text-[12.5px] text-muted-foreground max-w-sm">
              Crea una campaña para enviar un mensaje por WhatsApp o email a todos tus leads, o solo a los de ciertas etiquetas o etapas.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {campaigns.map((c) => {
              const statusMeta = STATUS_META[c.status] ?? STATUS_META.BORRADOR;
              const channelMeta = CHANNEL_META[c.channel] ?? CHANNEL_META.WHATSAPP_PERSONAL;
              const editable = c.status === "BORRADOR" || c.status === "PROGRAMADA" || c.status === "PAUSADA";
              const busy = busyId === c.id;
              return (
                <div key={c.id} className="bg-white border border-gray-200 rounded-xl p-4 flex items-center gap-4" data-campaign={c.name}>
                  <div className="h-9 w-9 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: `${channelMeta.color}1A` }}>
                    <channelMeta.Icon className="h-[18px] w-[18px]" style={{ color: channelMeta.color }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-[13.5px] font-semibold text-gray-900 truncate">{c.name}</p>
                      <span className={cn("text-[10.5px] font-medium rounded-full px-2 py-0.5 shrink-0 flex items-center gap-1", statusMeta.className)}>
                        {c.status === "ENVIANDO" && <Loader2 className="h-3 w-3 animate-spin" />}{statusMeta.label}
                      </span>
                      <span className="text-[10.5px] font-medium text-gray-400 shrink-0">{channelMeta.label}</span>
                    </div>
                    <p className="text-[12px] text-muted-foreground truncate mt-0.5">{c.content}</p>
                    <div className="flex items-center gap-3 mt-1.5 text-[11px] text-gray-400 flex-wrap">
                      <span className="flex items-center gap-1"><Users className="h-3 w-3" /> {describeAudience(c.audience, tags)}</span>
                      <span data-testid="sent">{c.delivered} enviados</span>
                      {c.failed > 0 && <span className="text-red-500" data-testid="failed">{c.failed} fallidos</span>}
                      <span>{c.replied} respondieron</span>
                      {c.status === "PROGRAMADA" && c.scheduledAt && <span>Se envía: {new Date(c.scheduledAt).toLocaleString("es-DO")}</span>}
                      {c.sentAt && <span>Terminó: {new Date(c.sentAt).toLocaleString("es-DO")}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {editable && (
                      <button onClick={() => handleSendNow(c)} disabled={busy}
                        className="flex items-center gap-1 text-[12px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-2.5 py-1.5 transition-colors disabled:opacity-50">
                        <Send className="h-3.5 w-3.5" /> {c.totalSent > 0 ? "Continuar envío" : "Enviar ahora"}
                      </button>
                    )}
                    {(c.status === "PROGRAMADA" || c.status === "ENVIANDO") && (
                      <button onClick={() => handlePause(c.id)} disabled={busy} title="Pausar" className="p-1.5 text-gray-400 hover:text-amber-600 hover:bg-amber-50 rounded-md transition-colors"><Pause className="h-4 w-4" /></button>
                    )}
                    {c.status === "PAUSADA" && c.scheduledAt && (
                      <button onClick={() => handleResume(c.id)} disabled={busy} title="Reanudar programación" className="p-1.5 text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-md transition-colors"><Play className="h-4 w-4" /></button>
                    )}
                    {editable && (
                      <>
                        <button onClick={() => { setEditing(c); setModalOpen(true); }}
                          className="text-[12px] font-medium text-primary hover:bg-primary/5 rounded-md px-2 py-1.5 transition-colors">Editar</button>
                        <button onClick={() => handleCancel(c.id)} disabled={busy} title="Cancelar" className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"><Ban className="h-4 w-4" /></button>
                      </>
                    )}
                    {c.status !== "ENVIANDO" && (
                      <button onClick={() => handleDelete(c.id)} disabled={busy} title="Eliminar" className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"><Trash2 className="h-4 w-4" /></button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <AnimatePresence>
        {modalOpen && (
          <CampaignModal
            workspaceId={workspaceId}
            editing={editing}
            tags={tags}
            stageNames={stageNames}
            onClose={() => setModalOpen(false)}
            onSaved={() => { setModalOpen(false); router.refresh(); }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function ChipToggle({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cn("text-[11.5px] rounded-full border px-2.5 py-1 transition-colors",
        active ? "bg-primary text-white border-primary" : "bg-white text-gray-600 border-gray-200 hover:border-gray-300")}>
      {children}
    </button>
  );
}

function CampaignModal({ workspaceId, editing, tags, stageNames, onClose, onSaved }: {
  workspaceId: string; editing: Campaign | null; tags: TagOption[]; stageNames: string[]; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [channel, setChannel] = useState<CampaignChannel>(editing?.channel === "EMAIL" ? "EMAIL" : "WHATSAPP_PERSONAL");
  const [subject, setSubject] = useState(editing?.subject ?? "");
  const [content, setContent] = useState(editing?.content ?? "");
  const [tagIds, setTagIds] = useState<string[]>(editing?.audience.tagIds ?? []);
  const [stages, setStages] = useState<string[]>(editing?.audience.stageNames ?? []);
  const [scheduledAt, setScheduledAt] = useState(() => { if (!editing?.scheduledAt || editing.status === "BORRADOR") return ""; const d = new Date(editing.scheduledAt); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
  const [recipients, setRecipients] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Cuántos contactos la recibirían con la audiencia y el canal elegidos.
  useEffect(() => {
    let cancelled = false;
    setRecipients(null);
    previewCampaignAudience(workspaceId, channel, { tagIds, stageNames: stages })
      .then((r) => { if (!cancelled) setRecipients(unwrap(r).count); })
      .catch(() => { if (!cancelled) setRecipients(null); });
    return () => { cancelled = true; };
  }, [workspaceId, channel, tagIds, stages]);

  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  async function handleSave() {
    if (!name.trim()) { setError("El nombre es obligatorio."); return; }
    if (!content.trim()) { setError("El contenido del mensaje es obligatorio."); return; }
    if (channel === "EMAIL" && !subject.trim()) { setError("El asunto es obligatorio para email."); return; }
    setSaving(true);
    setError("");
    const payload = {
      name: name.trim(), type: "BROADCAST" as const, channel,
      subject: channel === "EMAIL" ? subject.trim() || null : null,
      content: content.trim(),
      scheduledAt: scheduledAt || null,
      audience: { tagIds, stageNames: stages },
    };
    try {
      if (editing) unwrap(await updateCampaign(editing.id, payload));
      else unwrap(await createCampaign(workspaceId, payload));
      onSaved();
    } catch (e) {
      setError(errorMessage(e, "No se pudo guardar la campaña."));
      setSaving(false);
    }
  }

  return (
    <ModalShell icon={Megaphone} iconColor="text-primary" iconBg="bg-primary/10"
      title={editing ? "Editar campaña" : "Nueva campaña"} subtitle="Mensaje masivo a tus leads" onClose={onClose}
      width={600}
      footer={<>
        <p className="text-[12px] text-gray-500" data-testid="recipients">
          {recipients === null ? "Calculando destinatarios…" : `${recipients} destinatario${recipients === 1 ? "" : "s"}`}
        </p>
        <div className="flex gap-2">
          <button onClick={onClose} className="text-[13px] font-medium text-gray-500 hover:bg-gray-100 rounded-md px-3.5 py-2 transition-colors">Cancelar</button>
          <button onClick={handleSave} disabled={saving}
            className="text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3.5 py-2 transition-colors disabled:opacity-50">
            {saving ? "Guardando…" : scheduledAt ? "Programar" : "Guardar borrador"}
          </button>
        </div>
      </>}>
      <div className="p-5 space-y-4">
        <div className="grid grid-cols-[1fr_180px] gap-3">
          <div>
            <FieldLabel required>Nombre</FieldLabel>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Promo fin de mes"
              className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          </div>
          <div>
            <FieldLabel>Canal</FieldLabel>
            <select value={channel} onChange={(e) => setChannel(e.target.value as CampaignChannel)} aria-label="Canal"
              className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary bg-white">
              <option value="WHATSAPP_PERSONAL">WhatsApp</option>
              <option value="EMAIL">Email</option>
            </select>
          </div>
        </div>

        <div>
          <FieldLabel>Audiencia</FieldLabel>
          <p className="text-[11px] text-muted-foreground mb-1.5">Sin filtros se envía a todos los leads activos. Se excluyen los que tienen &quot;No molestar&quot; en este canal.</p>
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              <span className="text-[11px] text-gray-400 self-center mr-1">Etiquetas:</span>
              {tags.map((t) => <ChipToggle key={t.id} active={tagIds.includes(t.id)} onClick={() => toggle(tagIds, setTagIds, t.id)}>{t.name}</ChipToggle>)}
            </div>
          )}
          {stageNames.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              <span className="text-[11px] text-gray-400 self-center mr-1">Etapas:</span>
              {stageNames.map((s) => <ChipToggle key={s} active={stages.includes(s)} onClick={() => toggle(stages, setStages, s)}>{s}</ChipToggle>)}
            </div>
          )}
        </div>

        {channel === "EMAIL" && (
          <div>
            <FieldLabel required>Asunto</FieldLabel>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Asunto del correo"
              className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          </div>
        )}
        <div>
          <FieldLabel required>Mensaje</FieldLabel>
          <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={4} placeholder="Hola {{nombre}}, tenemos nuevas propiedades que te pueden interesar…"
            className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary resize-none" />
          <p className="text-[11px] text-muted-foreground mt-1">Puedes usar {"{{nombre}}"} y {"{{apellido}}"} para personalizar.</p>
        </div>
        <div>
          <FieldLabel>Programar para (opcional)</FieldLabel>
          <input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)}
            className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          <p className="text-[11px] text-muted-foreground mt-1">Sin fecha queda como borrador y la envías con &quot;Enviar ahora&quot;.</p>
        </div>
        {error && <p className="text-[11.5px] text-red-500">{error}</p>}
      </div>
    </ModalShell>
  );
}
