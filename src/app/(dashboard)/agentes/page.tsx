import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { AgentesClient } from "@/components/agentes/agentes-client";
import { ensureWorkspaceAgent } from "@/lib/agent/defaults";

export default async function AgentesPage() {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");
  const workspaceId = ctx.workspace.id;

  // Un solo agente por inmobiliaria: se crea (o se adopta el existente) con la configuración pre-hecha.
  const agent = await ensureWorkspaceAgent(workspaceId);
  const members = await prisma.workspaceUser.findMany({
    where: { workspaceId, isActive: true },
    include: { user: { select: { id: true, name: true } } },
    orderBy: { joinedAt: "asc" },
  });

  const studioAgent = {
    id: agent.id,
    status: agent.status,
    channels: agent.channels as string[],
    profile: agent.profile,
    channelSettings: agent.channelSettings,
    actions: agent.actions,
    respondToImages: agent.respondToImages,
    respondToVoiceNotes: agent.respondToVoiceNotes,
    respondToPdfs: agent.respondToPdfs,
    waitTimeValue: agent.waitTimeValue,
    waitTimeUnit: agent.waitTimeUnit,
    defaultOwnerUserId: agent.defaultOwnerUserId,
    updatedAt: agent.updatedAt.toISOString(),
  };

  return <AgentesClient studioAgent={studioAgent} advisors={members.map((m) => ({ id: m.user.id, name: m.user.name }))} />;
}
