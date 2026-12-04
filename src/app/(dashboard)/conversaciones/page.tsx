import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { conversationInclude, loadConversationProperties, serializeConversations } from "@/lib/conversations/payload";
import { ConversacionesClient } from "@/components/conversaciones/conversaciones-client";

export default async function ConversacionesPage() {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");
  const workspaceId = ctx.workspace.id;

  const [conversationRows, pipeline, properties] = await Promise.all([
    prisma.conversation.findMany({
      where: { workspaceId },
      include: conversationInclude,
      orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
    }),
    prisma.pipeline.findFirst({
      where: { workspaceId },
      include: { stages: { select: { id: true, name: true, color: true, order: true }, orderBy: { order: "asc" } } },
    }),
    loadConversationProperties(workspaceId),
  ]);

  const stages = pipeline?.stages ?? [];
  const serialized = serializeConversations(conversationRows);

  return (
    <ConversacionesClient
      conversations={serialized}
      stages={stages}
      pipelineId={pipeline?.id ?? null}
      properties={properties}
    />
  );
}
