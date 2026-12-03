"use server";

import { assertOwns, requireCtx } from "@/lib/auth/guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { UserError, safeAction } from "@/lib/action-error";
import { phoneVariants } from "@/lib/leads/phone";
import { DND_CHANNELS, type DndChannel } from "@/lib/leads/dnd";
import { LISTING_TYPES, PROPERTY_TYPES } from "@/lib/properties/labels";
import type { LeadSource, ListingType, PropertyType } from "@prisma/client";

const SOURCES: LeadSource[] = ["WHATSAPP", "FACEBOOK", "INSTAGRAM", "TIKTOK", "WEB", "REFERIDO", "MANUAL", "LLAMADA", "EMAIL", "WALK_IN"];

export type LeadProfile = {
  id: string; firstName: string; lastName: string | null; phone: string; email: string | null;
  source: LeadSource; notes: string | null;
  desiredPropertyType: PropertyType | null; desiredListingType: ListingType | null;
  desiredCity: string | null; desiredSector: string | null; desiredBedrooms: number | null;
  budgetMin: number | null; budgetMax: number | null; budgetCurrency: string;
  dndChannels: string[];
  assignedUser: { id: string; name: string } | null;
  tags: { id: string; name: string; color: string }[];
  users: { id: string; name: string }[];
};

export async function getLeadProfile(leadId: string): Promise<LeadProfile> {
  const ctx = await requireCtx();
  await assertOwns("lead", leadId, ctx.workspace.id);
  const [lead, members] = await Promise.all([
    prisma.lead.findUniqueOrThrow({
      where: { id: leadId },
      select: {
        id: true, firstName: true, lastName: true, phone: true, email: true, source: true, notes: true,
        desiredPropertyType: true, desiredListingType: true, desiredCity: true, desiredSector: true, desiredBedrooms: true,
        budgetMin: true, budgetMax: true, budgetCurrency: true, dndChannels: true,
        assignedUser: { select: { id: true, name: true } },
        tags: { select: { id: true, name: true, color: true } },
      },
    }),
    prisma.workspaceUser.findMany({ where: { workspaceId: ctx.workspace.id, isActive: true }, select: { user: { select: { id: true, name: true } } } }),
  ]);
  return { ...lead, users: members.map((m) => m.user) };
}

export type LeadProfileInput = {
  firstName: string; lastName?: string | null; phone: string; email?: string | null; source?: string;
  notes?: string | null; desiredPropertyType?: string | null; desiredListingType?: string | null;
  desiredCity?: string | null; desiredSector?: string | null; desiredBedrooms?: number | string | null;
  budgetMin?: number | string | null; budgetMax?: number | string | null; budgetCurrency?: string;
};

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

async function updateLeadProfile__impl(leadId: string, data: LeadProfileInput) {
  const ctx = await requireCtx();
  await assertOwns("lead", leadId, ctx.workspace.id);
  const firstName = str(data.firstName);
  const phone = str(data.phone);
  if (!firstName) throw new UserError("El nombre es obligatorio.");
  if (!phone || phone.replace(/\D/g, "").length < 7) throw new UserError("El teléfono no es válido.");
  const email = str(data.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("El email no es válido.");
  const dup = await prisma.lead.findFirst({
    where: { workspaceId: ctx.workspace.id, isActive: true, phone: { in: phoneVariants(phone) }, id: { not: leadId } },
    select: { firstName: true, lastName: true },
  });
  if (dup) throw new UserError(`Ese teléfono ya es de otro lead: ${[dup.firstName, dup.lastName].filter(Boolean).join(" ")}.`);
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      firstName, lastName: str(data.lastName), phone, email,
      ...(SOURCES.includes(data.source as LeadSource) && { source: data.source as LeadSource }),
      notes: str(data.notes),
      desiredPropertyType: PROPERTY_TYPES.includes(data.desiredPropertyType as PropertyType) ? (data.desiredPropertyType as PropertyType) : null,
      desiredListingType: LISTING_TYPES.includes(data.desiredListingType as ListingType) ? (data.desiredListingType as ListingType) : null,
      desiredCity: str(data.desiredCity), desiredSector: str(data.desiredSector),
      desiredBedrooms: num(data.desiredBedrooms), budgetMin: num(data.budgetMin), budgetMax: num(data.budgetMax),
      budgetCurrency: data.budgetCurrency === "USD" ? "USD" : "DOP",
    },
  });
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
  revalidatePath("/conversaciones");
}

async function setLeadDnd__impl(leadId: string, channel: DndChannel, on: boolean) {
  const ctx = await requireCtx();
  await assertOwns("lead", leadId, ctx.workspace.id);
  if (!DND_CHANNELS.includes(channel)) throw new UserError("Canal no válido.");
  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: leadId }, select: { dndChannels: true } });
  const set = new Set(lead.dndChannels);
  if (on) set.add(channel); else set.delete(channel);
  await prisma.lead.update({ where: { id: leadId }, data: { dndChannels: [...set] } });
  await prisma.activity.create({
    data: { workspaceId: ctx.workspace.id, leadId, userId: ctx.user.id, type: "LEAD_UPDATED", description: `${on ? "Activó" : "Quitó"} "No molestar" por ${channel === "LLAMADA" ? "llamada" : channel === "WHATSAPP" ? "WhatsApp" : channel === "EMAIL" ? "email" : "SMS"}.` },
  });
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/conversaciones");
  return [...set];
}

// ── Envoltorios: los errores para el usuario llegan con su mensaje real (ver src/lib/action-error.ts) ──
export async function updateLeadProfile(...args: Parameters<typeof updateLeadProfile__impl>) { return safeAction(() => updateLeadProfile__impl(...args)); }
export async function setLeadDnd(...args: Parameters<typeof setLeadDnd__impl>) { return safeAction(() => setLeadDnd__impl(...args)); }
