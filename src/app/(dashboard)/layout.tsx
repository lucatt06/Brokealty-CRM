import { redirect } from "next/navigation";
import { Sidebar } from "@/components/layout/sidebar";
import { UnreadBadgeProvider } from "@/components/layout/unread-badge-context";
import { prisma } from "@/lib/prisma";
import { getActiveWorkspace, listAllWorkspacesForSwitcher, listMyWorkspacesForSwitcher } from "@/lib/auth/active-workspace";
import { ErrorToaster } from "@/components/layout/error-toaster";
import { dayBoundsIn, workspaceTimezone } from "@/lib/dates";

async function getSidebarBadges(workspaceId: string) {
  const { end: todayEnd } = dayBoundsIn(await workspaceTimezone(workspaceId));

  const [unreadConversations, pendingTasks] = await Promise.all([
    // Conversaciones con al menos un mensaje INBOUND no leído
    prisma.conversation.count({
      where: {
        workspaceId,
        messages: {
          some: { isRead: false, direction: "INBOUND" },
        },
      },
    }),
    // Tareas vencidas o de hoy, sin completar ni cancelar
    prisma.task.count({
      where: {
        workspaceId,
        status: { notIn: ["COMPLETADA", "CANCELADA"] },
        dueAt: { not: null, lt: todayEnd },
      },
    }),
  ]);

  return { unreadConversaciones: unreadConversations, pendingTasks };
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");

  const [badges, allWorkspaces] = await Promise.all([
    getSidebarBadges(ctx.workspace.id),
    ctx.isSuperAdmin ? listAllWorkspacesForSwitcher() : listMyWorkspacesForSwitcher(ctx.user.id),
  ]);

  return (
    <UnreadBadgeProvider initialCount={badges.unreadConversaciones}>
      <div className="flex h-screen overflow-hidden bg-background">
        <Sidebar
          badges={badges}
          currentUser={{ name: ctx.user.name, role: ctx.role }}
          workspace={ctx.workspace}
          allWorkspaces={allWorkspaces}
          isSuperAdmin={ctx.isSuperAdmin}
        />
        <div className="flex flex-1 flex-col overflow-hidden">
          {children}
        </div>
        <ErrorToaster />
      </div>
    </UnreadBadgeProvider>
  );
}
