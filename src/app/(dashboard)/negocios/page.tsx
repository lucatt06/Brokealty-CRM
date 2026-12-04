import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { loadConversationProperties, loadLeadConversations } from "@/lib/conversations/payload";
import { KanbanBoard } from "@/components/pipeline/kanban-board";

export default async function NegociosPage({ searchParams }: { searchParams?: { lead?: string } }) {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");
  const workspaceId = ctx.workspace.id;

  const [pipeline, leads, properties, workspaceUsers] = await Promise.all([
    prisma.pipeline.findFirst({
      where: { workspaceId },
      include: {
        stages: { orderBy: { order: "asc" } },
        deals: {
          where: { lead: { isActive: true } },
          include: {
            lead: {
              select: {
                id: true, firstName: true, lastName: true, phone: true,
                // Campañas que recibió este contacto (filtro "Campaña" del tablero).
                campaignRecipients: { where: { status: "SENT" }, select: { campaign: { select: { id: true, name: true } } } },
                activities: {
                  select: { id: true, type: true, description: true, createdAt: true },
                  orderBy: { createdAt: "desc" },
                  take: 60,
                },
              },
            },
            property: { select: { id: true, title: true } },
            stage: { select: { id: true, name: true, color: true, order: true, probability: true } },
            assignedTo: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    prisma.lead.findMany({
      where: { workspaceId, isActive: true },
      select: { id: true, firstName: true, lastName: true, phone: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.property.findMany({
      where: { workspaceId },
      select: { id: true, title: true, priceDOP: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.workspaceUser.findMany({
      where: { workspaceId },
      select: { user: { select: { id: true, name: true } } },
    }),
  ]);

  if (!pipeline) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <p className="text-sm">No hay un pipeline configurado aún.</p>
      </div>
    );
  }

  const serialized = {
    ...pipeline,
    deals: pipeline.deals.map((d) => ({
      ...d,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
      closedAt: d.closedAt?.toISOString() ?? null,
      expectedCloseAt: d.expectedCloseAt?.toISOString() ?? null,
      lead: {
        ...d.lead,
        campaigns: d.lead.campaignRecipients.map((r) => r.campaign),
        activities: d.lead.activities.map((a) => ({
          ...a,
          createdAt: a.createdAt.toISOString(),
        })),
      },
    })),
  };

  const users = workspaceUsers.map((wu) => wu.user);

  // Panel lateral del contacto (?lead=ID): chat + detalle, igual que en Conversaciones. Se recarga con router.refresh().
  const drawerLeadId = typeof searchParams?.lead === "string" ? searchParams.lead : null;
  const drawerData = drawerLeadId
    ? {
        leadId: drawerLeadId,
        conversations: await loadLeadConversations(workspaceId, drawerLeadId),
        properties: await loadConversationProperties(workspaceId),
      }
    : null;

  return (
    <KanbanBoard
      pipeline={serialized}
      workspaceId={workspaceId}
      leads={leads}
      properties={properties}
      users={users}
      drawerData={drawerData}
    />
  );
}
