import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { KnowledgeBaseListClient } from "@/components/agentes/knowledge-base-list-client";

export default async function BaseDeConocimientoPage() {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");
  if (ctx.role === "AGENTE") notFound();
  const workspaceId = ctx.workspace.id;

  const bases = await prisma.knowledgeBase.findMany({
    where: { workspaceId },
    include: { _count: { select: { items: true } } },
    orderBy: { createdAt: "desc" },
  });

  return (
    <div className="flex flex-col h-full bg-[#F5F5F5] overflow-y-auto">
      <KnowledgeBaseListClient
        workspaceId={workspaceId}
        bases={bases.map((k) => ({ id: k.id, name: k.name, itemsCount: k._count.items, createdAt: k.createdAt.toISOString(), updatedAt: k.updatedAt.toISOString() }))}
      />
    </div>
  );
}
