import { prisma } from "@/lib/prisma";

export const DND_CHANNELS = ["WHATSAPP", "EMAIL", "SMS", "LLAMADA"] as const;
export type DndChannel = (typeof DND_CHANNELS)[number];

export const DND_LABELS: Record<DndChannel, string> = { WHATSAPP: "WhatsApp", EMAIL: "Email", SMS: "SMS", LLAMADA: "Llamada" };

/** Canal "No molestar" que corresponde al canal de una conversación. */
export function dndChannelFor(conversationChannel: string): DndChannel | null {
  if (conversationChannel === "WHATSAPP" || conversationChannel === "WHATSAPP_PERSONAL") return "WHATSAPP";
  if (conversationChannel === "EMAIL") return "EMAIL";
  if (conversationChannel === "SMS") return "SMS";
  return null;
}

/** true si el lead pidió no ser contactado por ese canal de conversación. */
export async function isLeadDnd(leadId: string | null | undefined, conversationChannel: string): Promise<boolean> {
  const ch = dndChannelFor(conversationChannel);
  if (!leadId || !ch) return false;
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { dndChannels: true } });
  return !!lead?.dndChannels.includes(ch);
}
