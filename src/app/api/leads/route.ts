import { prisma } from "@/lib/prisma";
import { phoneVariants } from "@/lib/leads/phone";
import { ENTRY_STAGE_NAME } from "@/lib/pipeline/default-stages";
import { NextRequest, NextResponse } from "next/server";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { fireAutomationTrigger } from "@/lib/jobs/run-automations";
import { getDefaultPipelineEntryStage } from "@/lib/leads/default-deal";
import { LISTING_TYPES, PROPERTY_TYPES } from "@/lib/properties/labels";


export async function POST(req: NextRequest) {
  const ctx = await getActiveWorkspace();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const WORKSPACE_ID = ctx.workspace.id;

  const body = await req.json();
  if (!body?.firstName?.trim?.() || !body?.phone?.trim?.()) {
    return NextResponse.json({ error: "Nombre y teléfono son obligatorios." }, { status: 400 });
  }
  if (body.assignedTo) {
    const isMember = await prisma.workspaceUser.count({ where: { userId: body.assignedTo, workspaceId: WORKSPACE_ID, isActive: true } });
    if (!isMember) return NextResponse.json({ error: "Ese usuario no pertenece al equipo." }, { status: 400 });
  }

  const digits = String(body.phone).replace(/\D/g, "");
  if (digits.length < 7) return NextResponse.json({ error: "El teléfono no es válido." }, { status: 400 });
  const variants = phoneVariants(String(body.phone));
  const dup = await prisma.lead.findFirst({
    where: { workspaceId: WORKSPACE_ID, isActive: true, phone: { in: variants } },
    select: { firstName: true, lastName: true },
  });
  if (dup) {
    return NextResponse.json({ error: `Ya existe un lead con ese teléfono: ${[dup.firstName, dup.lastName].filter(Boolean).join(" ")}.` }, { status: 409 });
  }

  const entryStage = await getDefaultPipelineEntryStage(WORKSPACE_ID);

  const lead = await prisma.$transaction(async (tx) => {
    const created = await tx.lead.create({
      data: {
        workspaceId: WORKSPACE_ID,
        firstName: body.firstName,
        lastName: body.lastName ?? null,
        phone: body.phone,
        email: body.email ?? null,
        source: body.source ?? "MANUAL",
        assignedTo: body.assignedTo ?? null,
        notes: body.notes ?? null,
        desiredPropertyType: PROPERTY_TYPES.includes(body.desiredPropertyType) ? body.desiredPropertyType : null,
        desiredListingType: LISTING_TYPES.includes(body.desiredListingType) ? body.desiredListingType : null,
        desiredCity: body.desiredCity?.trim() || null,
        desiredSector: body.desiredSector?.trim() || null,
        desiredBedrooms: body.desiredBedrooms ? Number(body.desiredBedrooms) : null,
        budgetMin: body.budgetMin ? Number(body.budgetMin) : null,
        budgetMax: body.budgetMax ? Number(body.budgetMax) : null,
        budgetCurrency: body.budgetCurrency === "USD" ? "USD" : "DOP",
        stage: ENTRY_STAGE_NAME,
        score: 0,
      },
      include: { assignedUser: { select: { id: true, name: true } } },
    });
    // Todo contacto nuevo entra al pipeline en su primera etapa — mismo criterio
    // que el webhook de WhatsApp.
    if (entryStage) {
      await tx.deal.create({
        data: {
          workspaceId: WORKSPACE_ID, leadId: created.id,
          pipelineId: entryStage.pipelineId, stageId: entryStage.stageId,
          currency: "DOP",
        },
      });
    }
    return created;
  });

  await fireAutomationTrigger(WORKSPACE_ID, "LEAD_CREATED", { leadId: lead.id });

  return NextResponse.json({
    ...lead,
    createdAt: lead.createdAt.toISOString(),
    updatedAt: lead.updatedAt.toISOString(),
    lastContact: null,
    scoreUpdatedAt: null,
  });
}

export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id requerido" }, { status: 400 });
  const ctx = await getActiveWorkspace();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { count } = await prisma.lead.updateMany({
    where: { id, workspaceId: ctx.workspace.id },
    data: { isActive: false },
  });
  if (count === 0) return NextResponse.json({ error: "Lead no encontrado" }, { status: 404 });

  return NextResponse.json({ ok: true });
}
