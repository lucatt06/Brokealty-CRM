import { prisma } from "@/lib/prisma";
import type { ActionDefinition } from "../types";

export const changeStageAction: ActionDefinition = {
  key: "change_stage",
  anthropicSchema: {
    name: "change_stage",
    description: "Cambia la etapa del pipeline del contacto (mueve su negocio abierto en el tablero).",
    input_schema: {
      type: "object",
      properties: { stage: { type: "string", description: "Nombre exacto de la etapa destino" } },
      required: ["stage"],
    },
  },
  execute: async (rawInput, ctx) => {
    if (!ctx.leadId) return "No hay contacto asociado.";
    const input = rawInput as { stage?: string };
    const stageName = String(input.stage ?? "").trim();
    if (!stageName) return "Nombre de etapa vacío.";

    const lead = await prisma.lead.findFirst({ where: { id: ctx.leadId, workspaceId: ctx.workspaceId }, select: { id: true } });
    if (!lead) return "Contacto no encontrado.";

    // El tablero de Negocios se mueve con Deal.stageId (Lead.stage no se usa para el pipeline).
    const deals = await prisma.deal.findMany({
      where: { leadId: lead.id, workspaceId: ctx.workspaceId, status: "OPEN" },
      select: { id: true, pipelineId: true, stage: { select: { name: true } } },
    });
    if (deals.length === 0) return "El contacto no tiene un negocio abierto en el pipeline.";

    let moved = 0;
    for (const deal of deals) {
      const stage = await prisma.pipelineStage.findFirst({
        where: { pipelineId: deal.pipelineId, name: { equals: stageName, mode: "insensitive" } },
        select: { id: true, name: true },
      });
      if (!stage || deal.stage?.name === stage.name) continue;
      await prisma.$transaction([
        prisma.deal.update({ where: { id: deal.id }, data: { stageId: stage.id } }),
        prisma.lead.update({ where: { id: lead.id }, data: { stage: stage.name } }),
        prisma.activity.create({
          data: {
            workspaceId: ctx.workspaceId,
            leadId: lead.id,
            type: "STAGE_CHANGED",
            description: `Etapa cambiada: ${deal.stage?.name ?? "Sin etapa"} → ${stage.name} (automático)`,
          },
        }),
      ]);
      moved++;
    }
    // No se dispara LEAD_STAGE_CHANGED aquí a propósito: una automatización que cambia etapa
    // y otra que reacciona al cambio podrían encadenarse sin fin.
    return moved ? `Etapa cambiada a "${stageName}".` : `La etapa "${stageName}" no existe en el pipeline del contacto o ya estaba ahí.`;
  },
};
