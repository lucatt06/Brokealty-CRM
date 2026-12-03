"use client";

import { useSearchParams } from "next/navigation";

import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Building2, User, Users, Plus, Shield, MoreVertical, Check, Globe, FileSignature, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useRouter } from "next/navigation";
import {
  updateWorkspaceGeneral, updateMyProfile, inviteTeamMember, updateMemberRole, toggleMemberActive, changeMyPassword, resendInvite,
} from "@/app/actions/settings";
import { PaginaWebTab, type WebsiteConfigInfo } from "@/components/pagina-web/pagina-web-tab";
import {
  createContractTemplate, updateContractTemplate, toggleContractTemplateActive, deleteContractTemplate,
} from "@/app/actions/contracts";
import {
  createAuthorizationRule, updateAuthorizationRule, toggleAuthorizationRuleActive, deleteAuthorizationRule,
} from "@/app/actions/sales-authorizations";
import { ModalShell, FieldLabel } from "@/components/agentes/action-modals";
import type { AuthorizationTrigger } from "@prisma/client";
import { unwrap } from "@/lib/action-result";

type WorkspaceInfo = {
  id: string; name: string; logoUrl: string | null; currency: string; timezone: string;
  whatsappNumber: string | null; facebookPageId: string | null; instagramHandle: string | null;
};
type CurrentUser = { id: string; name: string; email: string; phone: string | null; avatarUrl: string | null; role: string } | null;
type Member = {
  id: string; role: string; isActive: boolean; joinedAt: string; invitePending: boolean;
  user: { id: string; name: string; email: string; avatarUrl: string | null; phone: string | null };
};
type ContractTemplateInfo = { id: string; name: string; documentType: string; bodyTemplate: string; isActive: boolean };
type AuthorizationRuleInfo = {
  id: string; name: string; trigger: AuthorizationTrigger; discountPercentThreshold: number | null;
  amountThreshold: number | null; requiredApproverRole: string; isActive: boolean;
};

const ROLE_LABEL: Record<string, string> = { SUPER_ADMIN: "Super Admin", ADMIN: "Administrador", AGENTE: "Agente" };
const ROLE_COLOR: Record<string, string> = {
  SUPER_ADMIN: "bg-violet-100 text-violet-700",
  ADMIN: "bg-blue-100 text-blue-700",
  AGENTE: "bg-gray-100 text-gray-600",
};
const CURRENCIES = ["DOP", "USD"];
const CURRENCY_LABEL: Record<string, string> = { DOP: "Peso dominicano (RD$)", USD: "Dólar (US$)" };
const TIMEZONES = ["America/Santo_Domingo", "America/New_York", "America/Mexico_City", "America/Bogota"];
const TIMEZONE_LABEL: Record<string, string> = {
  "America/Santo_Domingo": "República Dominicana (Santo Domingo)",
  "America/New_York": "Nueva York / Miami",
  "America/Mexico_City": "Ciudad de México",
  "America/Bogota": "Bogotá / Lima / Panamá",
};
const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

type Tab = "general" | "perfil" | "equipo" | "pagina-web" | "contratos";

export function ConfiguracionClient({ workspace, currentUser, members, websiteConfig, workspaceSlug, contractTemplates, authorizationRules }: {
  workspace: WorkspaceInfo; currentUser: CurrentUser; members: Member[]; websiteConfig: WebsiteConfigInfo; workspaceSlug: string;
  contractTemplates: ContractTemplateInfo[]; authorizationRules: AuthorizationRuleInfo[];
}) {
  // ?tab=perfil abre directo esa pestaña (enlace "Mi perfil" del menú del usuario).
  const initialTab = useSearchParams().get("tab");
  const [tab, setTab] = useState<Tab>(initialTab === "perfil" || initialTab === "equipo" || initialTab === "pagina-web" || initialTab === "contratos" ? initialTab : "general");
  const canManageTeam = currentUser?.role === "SUPER_ADMIN" || currentUser?.role === "ADMIN";

  return (
    <div className="flex-1 overflow-y-auto bg-[#F5F5F5] p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Configuración</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Datos del negocio, tu perfil y el equipo.</p>
        </div>

        <div className="flex items-center gap-1 border-b border-gray-200">
          {([
            { key: "general", label: "General", Icon: Building2 },
            { key: "perfil", label: "Mi Perfil", Icon: User },
            { key: "equipo", label: "Equipo", Icon: Users },
            { key: "pagina-web", label: "Página Web", Icon: Globe },
            { key: "contratos", label: "Contratos", Icon: FileSignature },
          ] as const).map(({ key, label, Icon }) => (
            <button key={key} onClick={() => setTab(key)}
              className={cn("flex items-center gap-1.5 px-4 py-2.5 text-[13px] font-medium border-b-2 -mb-px transition-colors",
                tab === key ? "border-primary text-primary" : "border-transparent text-gray-500 hover:text-gray-700")}>
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>

        {tab === "general" && <GeneralTab workspace={workspace} />}
        {tab === "perfil" && <PerfilTab currentUser={currentUser} />}
        {tab === "equipo" && <EquipoTab workspaceId={workspace.id} members={members} canManage={canManageTeam} />}
        {tab === "pagina-web" && <PaginaWebTab workspaceId={workspace.id} config={websiteConfig} slug={workspaceSlug} />}
        {tab === "contratos" && <ContratosTab workspaceId={workspace.id} templates={contractTemplates} rules={authorizationRules} />}
      </div>
    </div>
  );
}

// ── General ──────────────────────────────────────────────────────
function GeneralTab({ workspace }: { workspace: WorkspaceInfo }) {
  const router = useRouter();
  const [name, setName] = useState(workspace.name);
  const [logoUrl, setLogoUrl] = useState(workspace.logoUrl ?? "");
  const [currency, setCurrency] = useState(workspace.currency);
  const [timezone, setTimezone] = useState(workspace.timezone);
  const [whatsappNumber, setWhatsappNumber] = useState(workspace.whatsappNumber ?? "");
  const [facebookPageId, setFacebookPageId] = useState(workspace.facebookPageId ?? "");
  const [instagramHandle, setInstagramHandle] = useState(workspace.instagramHandle ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function handleSave() {
    if (!name.trim()) { setError("El nombre del negocio es obligatorio."); return; }
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      unwrap(await updateWorkspaceGeneral(workspace.id, {
        name: name.trim(), logoUrl: logoUrl.trim() || null, currency, timezone,
        whatsappNumber: whatsappNumber.trim() || null, facebookPageId: facebookPageId.trim() || null, instagramHandle: instagramHandle.trim() || null,
      }));
      setSaved(true);
      router.refresh();
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(errMsg(e, "No se pudieron guardar los cambios."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
      <div>
        <FieldLabel required>Nombre del negocio</FieldLabel>
        <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
      </div>
      <div>
        <FieldLabel>URL del logo</FieldLabel>
        <input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…" className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <FieldLabel>Moneda</FieldLabel>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary bg-white">
            {CURRENCIES.map((c) => <option key={c} value={c}>{CURRENCY_LABEL[c] ?? c}</option>)}
          </select>
        </div>
        <div>
          <FieldLabel>Zona horaria</FieldLabel>
          <select value={timezone} onChange={(e) => setTimezone(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary bg-white">
            {(TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES]).map((t) => <option key={t} value={t}>{TIMEZONE_LABEL[t] ?? t}</option>)}
          </select>
        </div>
      </div>
      <div className="pt-2 border-t border-gray-100">
        <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-2.5">Información de contacto (referencial)</p>
        <div className="space-y-3">
          <div>
            <FieldLabel>WhatsApp</FieldLabel>
            <input value={whatsappNumber} onChange={(e) => setWhatsappNumber(e.target.value)} placeholder="+1 809 555 5555" className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          </div>
          <div>
            <FieldLabel>Facebook Page ID</FieldLabel>
            <input value={facebookPageId} onChange={(e) => setFacebookPageId(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          </div>
          <div>
            <FieldLabel>Instagram</FieldLabel>
            <input value={instagramHandle} onChange={(e) => setInstagramHandle(e.target.value)} placeholder="@usuario" className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground mt-2">Para conectar canales de verdad (WhatsApp, etc.) usa Integraciones — esto es solo información de referencia.</p>
      </div>
      {error && <p className="text-[12px] text-red-500">{error}</p>}
      <div className="flex justify-end pt-1">
        <button onClick={handleSave} disabled={saving}
          className="flex items-center gap-1.5 text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-4 py-2 transition-colors disabled:opacity-50">
          {saved ? <><Check className="h-3.5 w-3.5" /> Guardado</> : saving ? "Guardando…" : "Guardar cambios"}
        </button>
      </div>
    </div>
  );
}

// ── Mi Perfil ────────────────────────────────────────────────────
function PerfilTab({ currentUser }: { currentUser: CurrentUser }) {
  const router = useRouter();
  const [name, setName] = useState(currentUser?.name ?? "");
  const [phone, setPhone] = useState(currentUser?.phone ?? "");
  const [avatarUrl, setAvatarUrl] = useState(currentUser?.avatarUrl ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  if (!currentUser) {
    return <div className="bg-white border border-gray-200 rounded-xl p-5 text-[13px] text-muted-foreground">No se pudo cargar tu sesión.</div>;
  }

  async function handleSave() {
    if (!currentUser) return;
    if (!name.trim()) { setError("El nombre es obligatorio."); return; }
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      unwrap(await updateMyProfile(currentUser.id, { name: name.trim(), phone: phone.trim() || null, avatarUrl: avatarUrl.trim() || null }));
      setSaved(true);
      router.refresh();
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(errMsg(e, "No se pudo guardar tu perfil."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-14 w-14 rounded-full bg-primary/10 text-primary flex items-center justify-center text-lg font-semibold shrink-0 overflow-hidden">
          {avatarUrl ? <img src={avatarUrl} alt={name} className="h-full w-full object-cover" /> : name.slice(0, 2).toUpperCase()}
        </div>
        <div>
          <p className="text-[14px] font-semibold text-gray-900">{currentUser.name}</p>
          <span className={cn("text-[10.5px] font-medium rounded-full px-2 py-0.5", ROLE_COLOR[currentUser.role] ?? "bg-gray-100 text-gray-600")}>
            {ROLE_LABEL[currentUser.role] ?? currentUser.role}
          </span>
        </div>
      </div>
      <div>
        <FieldLabel required>Nombre</FieldLabel>
        <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
      </div>
      <div>
        <FieldLabel>Correo</FieldLabel>
        <input value={currentUser.email} disabled className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] bg-gray-50 text-gray-400" />
        <p className="text-[11px] text-muted-foreground mt-1">Es tu usuario para iniciar sesión; si necesitas cambiarlo, pídeselo al administrador de la plataforma.</p>
      </div>
      <div>
        <FieldLabel>Teléfono</FieldLabel>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 809 555 5555" className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
      </div>
      <div>
        <FieldLabel>URL de foto de perfil</FieldLabel>
        <input value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} placeholder="https://…" className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
      </div>
      {error && <p className="text-[12px] text-red-500">{error}</p>}
      <div className="flex justify-end pt-1">
        <button onClick={handleSave} disabled={saving}
          className="flex items-center gap-1.5 text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-4 py-2 transition-colors disabled:opacity-50">
          {saved ? <><Check className="h-3.5 w-3.5" /> Guardado</> : saving ? "Guardando…" : "Guardar cambios"}
        </button>
      </div>
      <PasswordSection />
    </div>
  );
}

function PasswordSection() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleChange() {
    if (!current || !next) { setMsg({ ok: false, text: "Completa la contraseña actual y la nueva." }); return; }
    if (next.length < 8) { setMsg({ ok: false, text: "La nueva contraseña debe tener al menos 8 caracteres." }); return; }
    if (next !== confirm) { setMsg({ ok: false, text: "La confirmación no coincide con la nueva contraseña." }); return; }
    setSaving(true);
    setMsg(null);
    try {
      unwrap(await changeMyPassword(current, next));
      setCurrent(""); setNext(""); setConfirm("");
      setMsg({ ok: true, text: "Contraseña actualizada." });
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e, "No se pudo cambiar la contraseña.") });
    } finally {
      setSaving(false);
    }
  }

  const inputCls = "w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary";
  return (
    <div className="pt-4 border-t border-gray-100 space-y-3">
      <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Cambiar contraseña</p>
      <div>
        <FieldLabel>Contraseña actual</FieldLabel>
        <input type="password" autoComplete="current-password" aria-label="Contraseña actual" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputCls} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <FieldLabel>Nueva contraseña</FieldLabel>
          <input type="password" autoComplete="new-password" aria-label="Nueva contraseña" value={next} onChange={(e) => setNext(e.target.value)} className={inputCls} />
        </div>
        <div>
          <FieldLabel>Confirmar nueva contraseña</FieldLabel>
          <input type="password" autoComplete="new-password" aria-label="Confirmar nueva contraseña" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls} />
        </div>
      </div>
      {msg && <p className={cn("text-[12px]", msg.ok ? "text-green-600" : "text-red-500")}>{msg.text}</p>}
      <div className="flex justify-end">
        <button onClick={handleChange} disabled={saving}
          className="text-[13px] font-medium text-primary border border-primary/30 hover:bg-primary/5 rounded-md px-4 py-2 transition-colors disabled:opacity-50">
          {saving ? "Cambiando…" : "Cambiar contraseña"}
        </button>
      </div>
    </div>
  );
}

// ── Equipo ───────────────────────────────────────────────────────
function EquipoTab({ workspaceId, members, canManage }: { workspaceId: string; members: Member[]; canManage: boolean }) {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<{ name: string; link: string; emailed: boolean } | null>(null);

  async function attempt(fn: () => Promise<unknown>) {
    setOpenMenuId(null);
    try {
      unwrap(await fn());
      router.refresh();
    } catch (e) {
      window.alert(errMsg(e, "No se pudo completar la acción."));
    }
  }
  function handleRoleChange(m: Member, role: "ADMIN" | "AGENTE") {
    return attempt(() => updateMemberRole(m.id, role));
  }
  function handleToggleActive(m: Member) {
    if (m.isActive && !window.confirm(`¿Desactivar a ${m.user.name}? Ya no podrá iniciar sesión hasta que lo reactives.`)) { setOpenMenuId(null); return; }
    return attempt(() => toggleMemberActive(m.id, !m.isActive));
  }
  async function handleResend(m: Member) {
    setOpenMenuId(null);
    try {
      const r = unwrap(await resendInvite(m.id));
      setInviteLink({ name: m.user.name, ...r });
    } catch (e) {
      window.alert(errMsg(e, "No se pudo generar la invitación."));
    }
  }

  return (
    <div className="space-y-3">
      {canManage && (
        <div className="flex justify-end">
          <button onClick={() => setInviteOpen(true)}
            className="flex items-center gap-1.5 text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3.5 py-2 transition-colors">
            <Plus className="h-4 w-4" /> Invitar miembro
          </button>
        </div>
      )}
      <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
        {members.map((m) => (
          <div key={m.id} data-member={m.user.email} className={cn("flex items-center gap-3 px-4 py-3", !m.isActive && "opacity-50")}>
            <div className="h-9 w-9 rounded-full bg-primary/10 text-primary flex items-center justify-center text-[12px] font-semibold shrink-0">
              {m.user.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-medium text-gray-900 truncate">{m.user.name}</p>
              <p className="text-[11.5px] text-muted-foreground truncate">{m.user.email}</p>
            </div>
            <span className={cn("text-[10.5px] font-medium rounded-full px-2 py-0.5 shrink-0", ROLE_COLOR[m.role] ?? "bg-gray-100 text-gray-600")}>
              {ROLE_LABEL[m.role] ?? m.role}
            </span>
            {m.invitePending && m.isActive && <span className="text-[10.5px] font-medium text-amber-600 bg-amber-50 rounded-full px-2 py-0.5 shrink-0">Invitación pendiente</span>}
            {!m.isActive && <span className="text-[10.5px] font-medium text-gray-400 shrink-0">Inactivo</span>}
            {canManage && m.role !== "SUPER_ADMIN" && (
              <div className="relative shrink-0">
                <button onClick={() => setOpenMenuId(openMenuId === m.id ? null : m.id)} className="p-1.5 text-gray-400 hover:bg-gray-100 rounded-md transition-colors">
                  <MoreVertical className="h-4 w-4" />
                </button>
                {openMenuId === m.id && (
                  <div className="absolute right-0 top-8 z-10 bg-white border border-gray-200 rounded-lg shadow-lg py-1 w-44">
                    <button onClick={() => handleRoleChange(m, m.role === "ADMIN" ? "AGENTE" : "ADMIN")}
                      className="w-full text-left px-3 py-2 text-[12.5px] text-gray-700 hover:bg-gray-50 flex items-center gap-2">
                      <Shield className="h-3.5 w-3.5" /> {m.role === "ADMIN" ? "Hacer Agente" : "Hacer Administrador"}
                    </button>
                    {m.invitePending && (
                      <button onClick={() => handleResend(m)}
                        className="w-full text-left px-3 py-2 text-[12.5px] text-gray-700 hover:bg-gray-50">
                        Reenviar invitación
                      </button>
                    )}
                    <button onClick={() => handleToggleActive(m)}
                      className="w-full text-left px-3 py-2 text-[12.5px] text-red-600 hover:bg-red-50">
                      {m.isActive ? "Desactivar" : "Reactivar"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <AnimatePresence>
        {inviteOpen && <InviteModal workspaceId={workspaceId} onClose={() => setInviteOpen(false)} onInvited={(r) => { setInviteOpen(false); setInviteLink(r); router.refresh(); }} />}
        {inviteLink && <InviteLinkModal info={inviteLink} onClose={() => setInviteLink(null)} />}
      </AnimatePresence>
    </div>
  );
}

function InviteLinkModal({ info, onClose }: { info: { name: string; link: string; emailed: boolean }; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(info.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copia el enlace:", info.link);
    }
  }
  return (
    <ModalShell icon={Users} iconColor="text-primary" iconBg="bg-primary/10" title="Invitación lista" subtitle={info.name} onClose={onClose} width={480}
      footer={<><div /><button onClick={onClose} className="text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3.5 py-2">Listo</button></>}>
      <div className="p-5 space-y-3">
        <p className={cn("text-[12.5px]", info.emailed ? "text-gray-600" : "text-amber-700")}>
          {info.emailed
            ? "Le enviamos un correo con el enlace para crear su contraseña. También puedes compartirle este enlace (válido 7 días):"
            : "No hay correo configurado en la plataforma, así que no se envió ningún email. Comparte este enlace con la persona (por WhatsApp, por ejemplo) para que cree su contraseña. Es válido por 7 días:"}
        </p>
        <div className="flex gap-2">
          <input readOnly value={info.link} data-testid="invite-link" className="flex-1 border border-gray-200 rounded-md px-3 py-2 text-[12px] font-mono bg-gray-50" onFocus={(e) => e.target.select()} />
          <button onClick={copy} className="text-[12.5px] font-medium text-primary border border-primary/30 hover:bg-primary/5 rounded-md px-3 py-2 shrink-0">
            {copied ? "Copiado" : "Copiar"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

function InviteModal({ workspaceId, onClose, onInvited }: { workspaceId: string; onClose: () => void; onInvited: (r: { name: string; link: string; emailed: boolean }) => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"ADMIN" | "AGENTE">("AGENTE");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleInvite() {
    if (!email.trim()) { setError("El correo es obligatorio."); return; }
    setSaving(true);
    setError("");
    try {
      const r = unwrap(await inviteTeamMember(workspaceId, email.trim(), name.trim(), role));
      onInvited({ name: name.trim() || email.trim(), ...r });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo invitar al usuario.");
      setSaving(false);
    }
  }

  return (
    <ModalShell icon={Users} iconColor="text-primary" iconBg="bg-primary/10" title="Invitar miembro" subtitle="Recibirá un enlace para crear su contraseña" onClose={onClose}
      width={440}
      footer={<>
        <div />
        <div className="flex gap-2">
          <button onClick={onClose} className="text-[13px] font-medium text-gray-500 hover:bg-gray-100 rounded-md px-3.5 py-2 transition-colors">Cancelar</button>
          <button onClick={handleInvite} disabled={saving}
            className="text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3.5 py-2 transition-colors disabled:opacity-50">
            {saving ? "Invitando…" : "Invitar"}
          </button>
        </div>
      </>}>
      <div className="p-5 space-y-3">
        <div>
          <FieldLabel required>Correo</FieldLabel>
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo@ejemplo.com" className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
        </div>
        <div>
          <FieldLabel>Nombre</FieldLabel>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
        </div>
        <div>
          <FieldLabel>Rol</FieldLabel>
          <select value={role} onChange={(e) => setRole(e.target.value as "ADMIN" | "AGENTE")} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary bg-white">
            <option value="AGENTE">Agente</option>
            <option value="ADMIN">Administrador</option>
          </select>
        </div>
        {error && <p className="text-[11.5px] text-red-500">{error}</p>}
      </div>
    </ModalShell>
  );
}

// ── Contratos + Autorización de venta (Fase 2B) ─────────────────────
const DOCUMENT_TYPES = ["Contrato de compraventa", "Contrato de alquiler", "Promesa de venta", "Contrato de exclusividad", "Recibo de reserva"];
/** Las plantillas viejas guardaban claves tipo "contrato_compraventa". */
const docTypeLabel = (t: string) => (t.includes("_") ? t.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : t);

const TRIGGER_LABELS: Record<AuthorizationTrigger, string> = {
  BELOW_MINIMUM_PRICE: "Precio por debajo del mínimo",
  DISCOUNT_THRESHOLD: "Descuento mayor a un %",
  FINANCED_SALE: "Venta financiada",
  HIGH_VALUE: "Monto alto",
  MANUAL: "Manual",
};

function ContratosTab({ workspaceId, templates, rules }: { workspaceId: string; templates: ContractTemplateInfo[]; rules: AuthorizationRuleInfo[] }) {
  const router = useRouter();
  const [templateModal, setTemplateModal] = useState<ContractTemplateInfo | "new" | null>(null);
  const [ruleModal, setRuleModal] = useState<AuthorizationRuleInfo | "new" | null>(null);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-gray-200 rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="text-[13px] font-semibold text-gray-900">Plantillas de contrato</p>
            <p className="text-[11.5px] text-muted-foreground">Se usan al generar el contrato desde una orden de venta.</p>
          </div>
          <button onClick={() => setTemplateModal("new")} className="flex items-center gap-1.5 text-[12.5px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3 py-1.5"><Plus className="h-3.5 w-3.5" /> Nueva plantilla</button>
        </div>
        <div className="divide-y divide-gray-100">
          {templates.map((t) => (
            <div key={t.id} data-template={t.name} className="flex items-center gap-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-gray-900 truncate">{t.name}</p>
                <p className="text-[11px] text-muted-foreground">{docTypeLabel(t.documentType)}</p>
              </div>
              {!t.isActive && <span className="text-[10.5px] text-gray-400">Inactiva</span>}
              <button onClick={() => setTemplateModal(t)} className="text-[11.5px] text-primary hover:underline">Editar</button>
              <button onClick={() => toggleContractTemplateActive(t.id, !t.isActive).then(unwrap).then(() => router.refresh()).catch((e: unknown) => window.alert(e instanceof Error ? e.message : "No se pudo completar la acción."))} className="text-[11.5px] text-muted-foreground hover:underline">{t.isActive ? "Desactivar" : "Activar"}</button>
              <button title="Eliminar plantilla" onClick={() => { if (confirm(`¿Eliminar la plantilla "${t.name}"? Los contratos ya generados no se borran.`)) deleteContractTemplate(t.id).then(unwrap).then(() => router.refresh()).catch((e: unknown) => window.alert(errMsg(e, "No se pudo eliminar."))); }} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
          {templates.length === 0 && <p className="text-[12px] text-muted-foreground py-2">Sin plantillas todavía.</p>}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="text-[13px] font-semibold text-gray-900">Reglas de autorización de venta</p>
            <p className="text-[11.5px] text-muted-foreground">Sin reglas activas, ninguna venta requiere autorización.</p>
          </div>
          <button onClick={() => setRuleModal("new")} className="flex items-center gap-1.5 text-[12.5px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3 py-1.5"><Plus className="h-3.5 w-3.5" /> Nueva regla</button>
        </div>
        <div className="divide-y divide-gray-100">
          {rules.map((r) => (
            <div key={r.id} data-auth-rule={r.name} className="flex items-center gap-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-gray-900 truncate">{r.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {TRIGGER_LABELS[r.trigger]}
                  {r.discountPercentThreshold != null && ` — umbral ${r.discountPercentThreshold}%`}
                  {r.amountThreshold != null && ` — más de ${new Intl.NumberFormat("es-DO").format(r.amountThreshold)}`}
                </p>
              </div>
              {!r.isActive && <span className="text-[10.5px] text-gray-400">Inactiva</span>}
              <button onClick={() => setRuleModal(r)} className="text-[11.5px] text-primary hover:underline">Editar</button>
              <button onClick={() => toggleAuthorizationRuleActive(r.id, !r.isActive).then(unwrap).then(() => router.refresh()).catch((e: unknown) => window.alert(e instanceof Error ? e.message : "No se pudo completar la acción."))} className="text-[11.5px] text-muted-foreground hover:underline">{r.isActive ? "Desactivar" : "Activar"}</button>
              <button title="Eliminar regla" onClick={() => { if (confirm(`¿Eliminar la regla "${r.name}"?`)) deleteAuthorizationRule(r.id).then(unwrap).then(() => router.refresh()).catch((e: unknown) => window.alert(e instanceof Error ? e.message : "No se pudo completar la acción.")); }} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
          {rules.length === 0 && <p className="text-[12px] text-muted-foreground py-2">Sin reglas configuradas — ninguna venta requiere autorización hoy.</p>}
        </div>
      </div>

      <AnimatePresence>
        {templateModal && (
          <TemplateModal workspaceId={workspaceId} template={templateModal === "new" ? null : templateModal} onClose={() => setTemplateModal(null)} onSaved={() => { setTemplateModal(null); router.refresh(); }} />
        )}
        {ruleModal && (
          <RuleModal workspaceId={workspaceId} rule={ruleModal === "new" ? null : ruleModal} onClose={() => setRuleModal(null)} onSaved={() => { setRuleModal(null); router.refresh(); }} />
        )}
      </AnimatePresence>
    </div>
  );
}

/** Deben coincidir con los valores de generateContract() en src/app/actions/contracts.ts. */
const PLACEHOLDERS: [string, string][] = [
  ["{{cliente.nombre}}", "Cliente"], ["{{cliente.telefono}}", "Teléfono del cliente"],
  ["{{propiedad.info}}", "Propiedad"], ["{{propiedad.direccion}}", "Dirección"],
  ["{{orden.numero}}", "N.º de orden"], ["{{orden.precio}}", "Precio"], ["{{orden.moneda}}", "Moneda"],
  ["{{orden.fecha}}", "Fecha"], ["{{agente.nombre}}", "Agente"],
];

function TemplateModal({ workspaceId, template, onClose, onSaved }: { workspaceId: string; template: ContractTemplateInfo | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(template?.name ?? "");
  const [documentType, setDocumentType] = useState(template ? docTypeLabel(template.documentType) : DOCUMENT_TYPES[0]);
  const [bodyTemplate, setBodyTemplate] = useState(template?.bodyTemplate ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSave() {
    if (!name.trim()) { setError("La plantilla necesita un nombre."); return; }
    if (!bodyTemplate.trim()) { setError("Escribe el contenido de la plantilla."); return; }
    setSaving(true);
    setError("");
    try {
      if (template) unwrap(await updateContractTemplate(template.id, { name, documentType, bodyTemplate }));
      else unwrap(await createContractTemplate(workspaceId, { name, documentType, bodyTemplate }));
      onSaved();
    } catch (e) {
      setError(errMsg(e, "No se pudo guardar la plantilla."));
      setSaving(false);
    }
  }

  function insert(ph: string) {
    setBodyTemplate((b) => (b && !b.endsWith(" ") && !b.endsWith("\n") ? `${b} ${ph}` : `${b}${ph}`));
  }

  return (
    <ModalShell icon={FileSignature} iconColor="text-primary" iconBg="bg-primary/10" title={template ? "Editar plantilla" : "Nueva plantilla"} subtitle="Los campos entre llaves se reemplazan con los datos de la venta" onClose={onClose} width={560}
      footer={<>
        <div />
        <div className="flex gap-2">
          <button onClick={onClose} className="text-[13px] font-medium text-gray-500 hover:bg-gray-100 rounded-md px-3.5 py-2">Cancelar</button>
          <button onClick={handleSave} disabled={saving} className="text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3.5 py-2 disabled:opacity-50">{saving ? "Guardando…" : "Guardar"}</button>
        </div>
      </>}>
      <div className="p-5 space-y-3">
        <div>
          <FieldLabel required>Nombre</FieldLabel>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
        </div>
        <div>
          <FieldLabel>Tipo de documento</FieldLabel>
          <select aria-label="Tipo de documento" value={documentType} onChange={(e) => setDocumentType(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary bg-white">
            {(DOCUMENT_TYPES.includes(documentType) ? DOCUMENT_TYPES : [documentType, ...DOCUMENT_TYPES]).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <div>
          <FieldLabel required>Contenido de la plantilla</FieldLabel>
          <div className="flex flex-wrap gap-1 mb-1.5">
            {PLACEHOLDERS.map(([ph, label]) => (
              <button key={ph} type="button" onClick={() => insert(ph)} title={ph}
                className="text-[11px] rounded-full border border-gray-200 px-2 py-0.5 text-gray-600 hover:border-primary hover:text-primary">
                + {label}
              </button>
            ))}
          </div>
          <textarea aria-label="Contenido de la plantilla" value={bodyTemplate} onChange={(e) => setBodyTemplate(e.target.value)} rows={10}
            className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary font-mono resize-none" />
        </div>
        {error && <p className="text-[11.5px] text-red-500">{error}</p>}
      </div>
    </ModalShell>
  );
}

function RuleModal({ workspaceId, rule, onClose, onSaved }: { workspaceId: string; rule: AuthorizationRuleInfo | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(rule?.name ?? "");
  const [trigger, setTrigger] = useState<AuthorizationTrigger>(rule?.trigger ?? "BELOW_MINIMUM_PRICE");
  const [discountPercentThreshold, setDiscountPercentThreshold] = useState(rule?.discountPercentThreshold != null ? String(rule.discountPercentThreshold) : "");
  const [amountThreshold, setAmountThreshold] = useState(rule?.amountThreshold != null ? String(rule.amountThreshold) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSave() {
    if (!name.trim()) { setError("La regla necesita un nombre."); return; }
    setSaving(true);
    setError("");
    const data = {
      name, trigger,
      discountPercentThreshold: discountPercentThreshold ? Number(discountPercentThreshold) : null,
      amountThreshold: amountThreshold ? Number(amountThreshold) : null,
    };
    try {
      if (rule) unwrap(await updateAuthorizationRule(rule.id, data));
      else unwrap(await createAuthorizationRule(workspaceId, data));
      onSaved();
    } catch (e) {
      setError(errMsg(e, "No se pudo guardar la regla."));
      setSaving(false);
    }
  }

  return (
    <ModalShell icon={Shield} iconColor="text-primary" iconBg="bg-primary/10" title={rule ? "Editar regla" : "Nueva regla de autorización"} subtitle="Se evalúa cada vez que se intenta completar una venta" onClose={onClose} width={440}
      footer={<>
        <div />
        <div className="flex gap-2">
          <button onClick={onClose} className="text-[13px] font-medium text-gray-500 hover:bg-gray-100 rounded-md px-3.5 py-2">Cancelar</button>
          <button onClick={handleSave} disabled={saving} className="text-[13px] font-medium text-white bg-primary hover:bg-primary/90 rounded-md px-3.5 py-2 disabled:opacity-50">{saving ? "Guardando…" : "Guardar"}</button>
        </div>
      </>}>
      <div className="p-5 space-y-3">
        <div>
          <FieldLabel required>Nombre</FieldLabel>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
        </div>
        <div>
          <FieldLabel required>Se dispara cuando</FieldLabel>
          <select value={trigger} onChange={(e) => setTrigger(e.target.value as AuthorizationTrigger)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary bg-white">
            {(Object.keys(TRIGGER_LABELS) as AuthorizationTrigger[]).filter((t) => t !== "MANUAL").map((t) => <option key={t} value={t}>{TRIGGER_LABELS[t]}</option>)}
          </select>
        </div>
        {trigger === "DISCOUNT_THRESHOLD" && (
          <div>
            <FieldLabel required>Umbral de descuento (%)</FieldLabel>
            <input type="number" aria-label="Umbral de descuento" min="0" max="100" value={discountPercentThreshold} onChange={(e) => setDiscountPercentThreshold(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          </div>
        )}
        {trigger === "HIGH_VALUE" && (
          <div>
            <FieldLabel required>Ventas por encima de (en la moneda de la orden)</FieldLabel>
            <input type="number" aria-label="Umbral de monto" min="0" value={amountThreshold} onChange={(e) => setAmountThreshold(e.target.value)} className="w-full border border-gray-200 rounded-md px-3 py-2 text-[13px] outline-none focus:border-primary" />
          </div>
        )}
        {trigger === "BELOW_MINIMUM_PRICE" && <p className="text-[11.5px] text-muted-foreground">Usa el &quot;Precio mínimo&quot; de cada propiedad del catálogo.</p>}
        {trigger === "FINANCED_SALE" && <p className="text-[11.5px] text-muted-foreground">Ventas con financiamiento bancario o pago mixto.</p>}
        {error && <p className="text-[11.5px] text-red-500">{error}</p>}
      </div>
    </ModalShell>
  );
}
