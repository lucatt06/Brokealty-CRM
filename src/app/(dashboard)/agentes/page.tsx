import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { AgentesClient } from "@/components/agentes/agentes-client";
import { ensureWorkspaceAgent } from "@/lib/agent/defaults";

// Texto con el que la tool book_appointment registra las citas que agenda la IA.
const AI_BOOKING_PREFIX = "Cita agendada por el agente IA";

export default async function AgentesPage() {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");
  const workspaceId = ctx.workspace.id;
  const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);

  // Un solo agente por inmobiliaria: se crea (o se adopta el existente) con la configuración pre-hecha.
  const agent = await ensureWorkspaceAgent(workspaceId);

  const [members, aiConversations, knowledgeBases, aiBookings] = await Promise.all([
    prisma.workspaceUser.findMany({
      where: { workspaceId, isActive: true },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { joinedAt: "asc" },
    }),
    prisma.conversation.findMany({
      where: { workspaceId, isAiHandled: true },
      include: {
        lead: { select: { firstName: true, lastName: true } },
        messages: {
          where: { direction: "OUTBOUND", senderId: null },
          select: { sentAt: true },
          orderBy: { sentAt: "desc" },
          take: 500,
        },
        _count: { select: { messages: true } },
      },
      orderBy: { lastMessageAt: "desc" },
      take: 500,
    }),
    prisma.knowledgeBase.findMany({
      where: { workspaceId },
      include: { _count: { select: { items: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.activity.findMany({
      where: { workspaceId, type: "APPOINTMENT_CREATED", description: { startsWith: AI_BOOKING_PREFIX }, createdAt: { gte: since } },
      select: { createdAt: true },
    }),
  ]);

  const serializedAgents = [agent].map((a) => ({
    ...a,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  }));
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
  const advisors = members.map((m) => ({ id: m.user.id, name: m.user.name }));

  const serializedConversations = aiConversations.map((c) => ({
    id: c.id,
    leadId: c.leadId,
    channel: c.channel,
    leadName: c.lead ? `${c.lead.firstName} ${c.lead.lastName ?? ""}`.trim() : "Sin contacto",
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
    messageCount: c._count.messages,
    aiReplyDates: c.messages.map((m) => m.sentAt.toISOString()),
  }));

  const serializedKnowledgeBases = knowledgeBases.map((k) => ({
    id: k.id,
    name: k.name,
    itemsCount: k._count.items,
    createdAt: k.createdAt.toISOString(),
    updatedAt: k.updatedAt.toISOString(),
  }));

  return (
    <AgentesClient
      agents={serializedAgents}
      studioAgent={studioAgent}
      advisors={advisors}
      conversations={serializedConversations}
      aiBookingDates={aiBookings.map((b) => b.createdAt.toISOString())}
      workspaceId={workspaceId}
      knowledgeBases={serializedKnowledgeBases}
    />
  );
}
