import { redirect } from "next/navigation";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { prisma } from "@/lib/prisma";
import { BroPageClient } from "@/components/bro/bro-page-client";

export default async function BroPage() {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");
  const threads = await prisma.broThread.findMany({
    where: { workspaceId: ctx.workspace.id, userId: ctx.user.id },
    orderBy: { updatedAt: "desc" }, take: 100,
    select: { id: true, title: true, updatedAt: true },
  });
  return <BroPageClient initialThreads={threads.map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt.toISOString() }))} />;
}
