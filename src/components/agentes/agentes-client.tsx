"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ChevronDown, Check,
  Bot, Calendar as CalendarIcon, Info,
  Inbox,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { KnowledgeBaseListClient, type KnowledgeBaseSummary } from "@/components/agentes/knowledge-base-list-client";
import { AgentStudio, type StudioAgent, type StudioAdvisor } from "@/components/agentes/agent-studio";

// ── Types ─────────────────────────────────────────────────
type AiAgentStatus = "OFF" | "SUGGESTIVE" | "AUTO_PILOT";
type AgentChannel = "SMS" | "INSTAGRAM" | "FACEBOOK" | "CHAT_WIDGET" | "LIVE_CHAT" | "WHATSAPP";

export type Agent = {
  id: string; name: string; isPrimary: boolean; status: AiAgentStatus;
  channels: AgentChannel[];
  createdAt: string; updatedAt: string;
};

type AiConversation = {
  id: string; leadId: string | null; channel: string; leadName: string; lastMessageAt: string | null;
  messageCount: number; aiReplyDates: string[];
};

// ── Constants ─────────────────────────────────────────────
export const STATUS_CFG: Record<AiAgentStatus, { label: string; color: string; bg: string; border: string; dot: string }> = {
  OFF:         { label: "Apagado",         color: "text-gray-500",  bg: "bg-gray-100",  border: "border-gray-300",  dot: "bg-gray-400" },
  SUGGESTIVE:  { label: "Sugerencias",  color: "text-blue-700",  bg: "bg-blue-50",   border: "border-blue-300",  dot: "bg-blue-500" },
  AUTO_PILOT:  { label: "Piloto automático",  color: "text-green-700", bg: "bg-green-50",  border: "border-green-300", dot: "bg-green-500" },
};

export const CHANNEL_LABEL: Record<AgentChannel, string> = {
  SMS: "SMS", INSTAGRAM: "Instagram", FACEBOOK: "Facebook",
  CHAT_WIDGET: "Widget de chat", LIVE_CHAT: "Chat en vivo", WHATSAPP: "WhatsApp",
};

const CHANNEL_ORDER: AgentChannel[] = ["SMS", "INSTAGRAM", "FACEBOOK", "CHAT_WIDGET", "LIVE_CHAT", "WHATSAPP"];

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("es-DO", { day: "numeric", month: "short", year: "numeric" }) +
    " " + new Date(iso).toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit", hour12: true });
}

// ── Dashboard Tab ─────────────────────────────────────────
// Minutos que estimamos que ahorra cada respuesta de la IA (lo que tardaría una persona).
const MINUTES_SAVED_PER_REPLY = 2;

// Canal de la conversación → canal del agente (WhatsApp oficial y por QR son "WhatsApp" para el bot).
const CONVERSATION_CHANNEL_TO_AGENT: Record<string, AgentChannel | undefined> = {
  WHATSAPP: "WHATSAPP", WHATSAPP_PERSONAL: "WHATSAPP", FACEBOOK: "FACEBOOK", INSTAGRAM: "INSTAGRAM", SMS: "SMS",
};
const CONVERSATION_CHANNEL_LABEL: Record<string, string> = {
  WHATSAPP: "WhatsApp oficial", WHATSAPP_PERSONAL: "WhatsApp", FACEBOOK: "Facebook", INSTAGRAM: "Instagram",
  SMS: "SMS", EMAIL: "Email", LLAMADA: "Llamada", INTERNO: "Interno",
};

/** Fecha local YYYY-MM-DD (no UTC: a las 9pm en RD el ISO ya es "mañana"). */
function localDay(d: Date | string) {
  const x = typeof d === "string" ? new Date(d) : d;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

function fmtSaved(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function DashboardTab({ agents, conversations, aiBookingDates }: { agents: Agent[]; conversations: AiConversation[]; aiBookingDates: string[] }) {
  const today = localDay(new Date());
  const monthAgo = localDay(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000));
  const [channelFilter, setChannelFilter] = useState<AgentChannel | "">("");
  const [dateFrom, setDateFrom] = useState(monthAgo);
  const [dateTo, setDateTo] = useState(today);
  const [selectContact, setSelectContact] = useState("");

  // Hoy solo responde el agente principal en piloto automático (ver webhooks), así que las conversaciones se le atribuyen a él.
  const primaryAgent = agents.find((a) => a.isPrimary) ?? null;
  const inRange = (iso: string) => { const d = localDay(iso); return d >= dateFrom && d <= dateTo; };

  const filtered = conversations.filter((c) => {
    if (channelFilter && CONVERSATION_CHANNEL_TO_AGENT[c.channel] !== channelFilter) return false;
    if (selectContact && c.leadName !== selectContact) return false;
    return c.aiReplyDates.some(inRange) || (c.lastMessageAt !== null && inRange(c.lastMessageAt));
  });

  const repliesInRange = filtered.flatMap((c) => c.aiReplyDates.filter(inRange));
  const contactsWithReplies = filtered.filter((c) => c.aiReplyDates.some(inRange)).length;
  const totalReplies = repliesInRange.length;
  const bookings = channelFilter || selectContact ? null : aiBookingDates.filter(inRange).length;
  const totalMessages = filtered.reduce((sum, c) => sum + c.messageCount, 0);
  const avgMessages = filtered.length ? (totalMessages / filtered.length).toFixed(1) : null;
  const contactNames = Array.from(new Set(conversations.map((c) => c.leadName))).sort();

  // Contactos únicos atendidos por día (máx. 31 barras: si el rango es mayor, se ven los últimos 31 días).
  const days: string[] = [];
  for (let d = new Date(dateTo + "T12:00:00"); localDay(d) >= dateFrom && days.length < 31; d.setDate(d.getDate() - 1)) days.unshift(localDay(d));
  const perDay = days.map((day) => ({
    day,
    count: filtered.filter((c) => c.aiReplyDates.some((r) => localDay(r) === day)).length,
  }));
  const maxPerDay = Math.max(1, ...perDay.map((p) => p.count));

  const empty = <p className="text-[11px] text-gray-400 mt-1">No hay datos para el período seleccionado.</p>;

  return (
    <div className="p-6 space-y-4">
      {/* Filter bar */}
      <div className="flex items-center gap-2 flex-wrap">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-1.5 text-[12px] border border-gray-200 text-gray-600 rounded-lg px-3 py-2 hover:bg-gray-50 bg-white">
              {channelFilter ? CHANNEL_LABEL[channelFilter] : "Todos los canales"}
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onClick={() => setChannelFilter("")} className="text-xs">Todos los canales</DropdownMenuItem>
            <DropdownMenuSeparator />
            {CHANNEL_ORDER.map((c) => (
              <DropdownMenuItem key={c} onClick={() => setChannelFilter(c)} className="text-xs justify-between">
                {CHANNEL_LABEL[c]}
                {channelFilter === c && <Check className="h-3 w-3 ml-auto text-primary" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="flex items-center gap-2 border border-gray-200 rounded-lg px-3 py-2 bg-white">
          <input type="date" aria-label="Desde" value={dateFrom} max={dateTo} onChange={(e) => e.target.value && setDateFrom(e.target.value)}
            className="text-[12px] outline-none text-gray-600 w-[118px]" />
          <span className="text-gray-300">→</span>
          <input type="date" aria-label="Hasta" value={dateTo} min={dateFrom} onChange={(e) => e.target.value && setDateTo(e.target.value)}
            className="text-[12px] outline-none text-gray-600 w-[118px]" />
          <CalendarIcon className="h-3.5 w-3.5 text-gray-400" />
        </div>

        {primaryAgent && (
          <span className="text-[12px] text-gray-500 flex items-center gap-1.5">
            <Bot className="h-3.5 w-3.5" /> Responde: <span className="font-medium text-gray-700">{primaryAgent.name}</span>
            <span className="text-gray-400">({STATUS_CFG[primaryAgent.status].label.toLowerCase()})</span>
          </span>
        )}
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-4 gap-4">
        <div className="border-2 border-primary rounded-xl p-4 bg-white">
          <p className="text-[12px] text-primary font-medium mb-2">Contactos atendidos</p>
          <p className="text-[26px] font-bold text-gray-900" data-testid="kpi-contacts">{contactsWithReplies || "-"}</p>
          {!contactsWithReplies && empty}
        </div>
        <div className="border border-gray-200 rounded-xl p-4 bg-white">
          <p className="text-[12px] text-gray-500 font-medium mb-2">Respuestas de la IA</p>
          <p className="text-[26px] font-bold text-gray-900" data-testid="kpi-replies">{totalReplies || "-"}</p>
          {!totalReplies && empty}
        </div>
        <div className="border border-gray-200 rounded-xl p-4 bg-white">
          <p className="text-[12px] text-gray-500 font-medium mb-2">Citas agendadas por la IA</p>
          <p className="text-[26px] font-bold text-gray-900" data-testid="kpi-bookings">{bookings === null ? "—" : bookings || "-"}</p>
          {bookings === null
            ? <p className="text-[11px] text-gray-400 mt-1">Solo se calcula sin filtro de canal ni contacto.</p>
            : !bookings && empty}
        </div>
        <div className="border border-gray-200 rounded-xl p-4 bg-white">
          <p className="text-[12px] text-gray-500 font-medium mb-2 flex items-center gap-1" title={`Estimado: ${MINUTES_SAVED_PER_REPLY} minutos por cada respuesta de la IA`}>
            Tiempo ahorrado <Info className="h-3 w-3" />
          </p>
          <p className="text-[26px] font-bold text-gray-900">{totalReplies ? fmtSaved(totalReplies * MINUTES_SAVED_PER_REPLY) : "-"}</p>
          <p className="text-[11px] text-gray-400 mt-1">Estimado: {MINUTES_SAVED_PER_REPLY} min por respuesta.</p>
        </div>
      </div>

      {/* Chart panel */}
      <div className="border border-gray-200 rounded-xl bg-white p-5">
        <p className="text-[13px] font-semibold text-gray-700 flex items-center gap-1 mb-4">Contactos atendidos por día</p>
        {contactsWithReplies === 0 ? (
          <div className="flex items-center justify-center h-[200px] text-[13px] text-gray-400">No hay datos para el período seleccionado.</div>
        ) : (
          <div className="flex items-end gap-1 h-[200px]" role="img" aria-label="Contactos atendidos por día">
            {perDay.map((p) => (
              <div key={p.day} className="flex-1 flex flex-col items-center justify-end h-full gap-1" title={`${p.day}: ${p.count}`}>
                {p.count > 0 && <span className="text-[10px] text-gray-500">{p.count}</span>}
                <div className="w-full rounded-t bg-primary/80" style={{ height: `${(p.count / maxPerDay) * 160}px` }} />
                <span className="text-[9px] text-gray-400">{p.day.slice(8)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Message panels */}
      <div className="grid grid-cols-2 gap-4">
        <div className="border border-gray-200 rounded-xl bg-white p-5">
          <p className="text-[13px] font-semibold text-gray-700 mb-2">Mensajes en estas conversaciones</p>
          <p className="text-[24px] font-bold text-gray-900">{totalMessages || "-"}</p>
          {!totalMessages && empty}
        </div>
        <div className="border border-gray-200 rounded-xl bg-white p-5 flex items-center justify-between">
          <div>
            <p className="text-[13px] font-semibold text-gray-700 mb-2">Promedio de mensajes por contacto</p>
            <p className="text-[24px] font-bold text-gray-900">{avgMessages ?? "-"}</p>
          </div>
          {!avgMessages && <p className="text-[11px] text-gray-400">No hay datos para el período seleccionado.</p>}
        </div>
      </div>

      {/* Conversations */}
      <div className="border border-gray-200 rounded-xl bg-white overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <p className="text-[14px] font-semibold text-gray-800">Conversaciones con la IA ({filtered.length})</p>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex items-center gap-1.5 text-[12px] border border-gray-200 text-gray-600 rounded-lg px-3 py-1.5 hover:bg-gray-50">
                {selectContact || "Contacto"}
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-64 overflow-y-auto">
              <DropdownMenuItem onClick={() => setSelectContact("")} className="text-xs">Todos</DropdownMenuItem>
              {contactNames.map((n) => (
                <DropdownMenuItem key={n} onClick={() => setSelectContact(n)} className="text-xs">{n}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <table className="w-full text-[12px]">
          <thead className="bg-gray-50 border-b border-gray-100">
            <tr>
              <th className="text-left font-semibold text-gray-500 py-2.5 px-5">Contacto</th>
              <th className="text-left font-semibold text-gray-500 py-2.5 px-3">Canal</th>
              <th className="text-left font-semibold text-gray-500 py-2.5 px-3">Respuestas IA</th>
              <th className="text-left font-semibold text-gray-500 py-2.5 px-3">Último mensaje</th>
              <th className="text-left font-semibold text-gray-500 py-2.5 px-5">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-14">
                  <div className="flex flex-col items-center gap-2 text-gray-300">
                    <Inbox className="h-8 w-8" />
                    <span className="text-[12px] text-gray-400">Sin conversaciones en este período</span>
                  </div>
                </td>
              </tr>
            ) : filtered.map((c) => (
              <tr key={c.id} className="border-b border-gray-50 hover:bg-gray-50/60">
                <td className="py-2.5 px-5 text-gray-700">{c.leadName}</td>
                <td className="py-2.5 px-3 text-gray-500">{CONVERSATION_CHANNEL_LABEL[c.channel] ?? c.channel}</td>
                <td className="py-2.5 px-3 text-gray-500">{c.aiReplyDates.filter(inRange).length}</td>
                <td className="py-2.5 px-3 text-gray-500">{fmtDate(c.lastMessageAt)}</td>
                <td className="py-2.5 px-5">
                  {c.leadId
                    ? <Link href={`/leads/${c.leadId}`} className="text-primary hover:underline">Ver lead</Link>
                    : <span className="text-gray-400">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Main ──────────────────────────────────────────────────
type AgentesTab = "agente" | "dashboard" | "knowledge-base";

export function AgentesClient({ agents, studioAgent, advisors, conversations, aiBookingDates, workspaceId, knowledgeBases }: {
  agents: Agent[]; studioAgent: StudioAgent; advisors: StudioAdvisor[]; conversations: AiConversation[]; aiBookingDates: string[]; workspaceId: string; knowledgeBases: KnowledgeBaseSummary[];
}) {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab");
  const [tab, setTab] = useState<AgentesTab>(
    initialTab === "dashboard" ? "dashboard" : initialTab === "knowledge-base" ? "knowledge-base" : "agente"
  );

  return (
    <div className="flex flex-col h-full bg-[#F5F5F5] overflow-y-auto">
      <div className="bg-white border-b border-gray-100 px-6 pt-5">
        <div className="mb-4">
          <h1 className="text-[22px] font-bold text-gray-900">Agente de IA</h1>
          <p className="text-[13px] text-gray-400">Un solo asistente para WhatsApp, redes sociales y llamadas, con memoria compartida entre canales</p>
        </div>
        <div className="flex items-center gap-5">
          {([["agente", "Agente"], ["dashboard", "Resumen"], ["knowledge-base", "Base de conocimiento"]] as const).map(([key, label]) => (
            <button key={key} onClick={() => setTab(key)}
              className={cn("text-[13px] font-medium pb-2.5 border-b-2 -mb-px transition-colors",
                tab === key ? "text-primary border-primary" : "text-gray-500 border-transparent hover:text-gray-700")}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12 }}>
        {tab === "agente" && <AgentStudio agent={studioAgent} advisors={advisors} advisorExample={advisors[0]?.name ?? null} />}
        {tab === "dashboard" && <DashboardTab agents={agents} conversations={conversations} aiBookingDates={aiBookingDates} />}
        {tab === "knowledge-base" && <KnowledgeBaseListClient workspaceId={workspaceId} bases={knowledgeBases} />}
      </motion.div>
    </div>
  );
}
