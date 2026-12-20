"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { AgentStudio, AgentSettings, type StudioAgent, type StudioAdvisor } from "@/components/agentes/agent-studio";

type AgentesTab = "agente" | "configuracion";

// Etiquetas de canal que también usa el editor avanzado (/agentes/[id]).
type AgentChannel = "SMS" | "INSTAGRAM" | "FACEBOOK" | "CHAT_WIDGET" | "LIVE_CHAT" | "WHATSAPP";
export const CHANNEL_LABEL: Record<AgentChannel, string> = {
  SMS: "SMS", INSTAGRAM: "Instagram", FACEBOOK: "Facebook",
  CHAT_WIDGET: "Widget de chat", LIVE_CHAT: "Chat en vivo", WHATSAPP: "WhatsApp",
};

export function AgentesClient({ studioAgent, advisors }: { studioAgent: StudioAgent; advisors: StudioAdvisor[] }) {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<AgentesTab>(searchParams.get("tab") === "configuracion" ? "configuracion" : "agente");

  return (
    <div className="flex flex-col h-full bg-[#F5F5F5] overflow-y-auto">
      <div className="bg-white border-b border-gray-100 px-6 pt-5">
        <div className="mb-4">
          <h1 className="text-[22px] font-bold text-gray-900">Agente de IA</h1>
          <p className="text-[13px] text-gray-400">Un solo asistente para WhatsApp, redes sociales y llamadas, con memoria compartida entre canales</p>
        </div>
        <div className="flex items-center gap-5">
          {([["agente", "Agente"], ["configuracion", "Configuración"]] as const).map(([key, label]) => (
            <button key={key} onClick={() => setTab(key)}
              className={cn("text-[13px] font-medium pb-2.5 border-b-2 -mb-px transition-colors",
                tab === key ? "text-primary border-primary" : "text-gray-500 border-transparent hover:text-gray-700")}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12 }}>
        {tab === "agente" && <AgentStudio agent={studioAgent} advisorExample={advisors[0]?.name ?? null} />}
        {tab === "configuracion" && <AgentSettings agent={studioAgent} advisors={advisors} />}
      </motion.div>
    </div>
  );
}
