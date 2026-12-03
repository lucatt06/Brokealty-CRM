import { prisma } from "@/lib/prisma";
import type { ActionDefinition } from "../types";

export const assignUserAction: ActionDefinition = {
  key: "assign_user",
  anthropicSchema: {
    name: "assign_user",
    description: "Asigna (o desasigna, con userId vacío) el contacto a un usuario del workspace por su id exacto.",
    input_schema: {
      type: "object",
      properties: { userId: { type: "string", description: "Id del usuario a asignar; vacío para desasignar" } },
      required: [],
    },
  },
  execute: async (rawInput, ctx) => {
    if (!ctx.leadId) return "No hay contacto asociado.";
    const input = rawInput as { userId?: string | null };
    const userId = input.userId ? String(input.userId) : null;
    // El id viene de la IA o de la configuración de una automatización: nunca asignar a alguien de otro workspace.
    if (userId) {
      const member = await prisma.workspaceUser.findFirst({ where: { workspaceId: ctx.workspaceId, userId, isActive: true } });
      if (!member) return "Ese usuario no pertenece a este workspace; no se asignó.";
    }
    const { count } = await prisma.lead.updateMany({ where: { id: ctx.leadId, workspaceId: ctx.workspaceId }, data: { assignedTo: userId } });
    if (!count) return "Contacto no encontrado.";
    return userId ? "Lead asignado." : "Lead desasignado.";
  },
};
