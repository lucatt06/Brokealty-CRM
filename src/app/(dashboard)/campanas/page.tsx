import { unwrap } from "@/lib/action-result";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { listCampaigns } from "@/app/actions/campaigns";
import { CampanasClient } from "@/components/campanas/campanas-client";

export default async function CampanasPage() {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/sin-acceso");
  const workspaceId = ctx.workspace.id;

  const [campaigns, leadCount, tags, stages] = await Promise.all([
    listCampaigns(workspaceId).then(unwrap),
    prisma.lead.count({ where: { workspaceId, isActive: true } }),
    prisma.tag.findMany({ where: { workspaceId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.pipelineStage.findMany({ where: { pipeline: { workspaceId } }, select: { name: true }, orderBy: { order: "asc" } }),
  ]);

  return (
    <CampanasClient
      workspaceId={workspaceId}
      campaigns={campaigns}
      leadCount={leadCount}
      tags={tags}
      stageNames={Array.from(new Set(stages.map((s) => s.name)))}
    />
  );
}
