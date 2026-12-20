import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const BUILT_IN_TOOLS: Omit<Prisma.AgentToolCreateManyInput, "workspaceId">[] = [
  { key: "create_note", name: "Create Note", description: "Adds a note to a contact's record", category: "PLATFORM", method: "POST", examplePrompt: "Make a note that they called about refund.", isBuiltIn: true },
  { key: "create_task", name: "Create Task", description: "Creates a to-do in your CRM for your team", category: "PLATFORM", method: "POST", examplePrompt: "Can you remind the team to follow up?", isBuiltIn: true },
  { key: "enviar_informacion", name: "Enviar Informacion", description: "Usa esta tool para enviar la informacion al cliente cuando la solicite", category: "ADD_TAG", method: "POST", examplePrompt: null, isBuiltIn: true },
  { key: "get_availability", name: "Get Availability", description: "Checks your calendar for open slots", category: "PLATFORM", method: "POST", examplePrompt: "When are you available this week?", isBuiltIn: true },
  { key: "get_user_calendar_events", name: "Get User Calendar Events", description: "Looks up a contact's appointments", category: "PLATFORM", method: "POST", examplePrompt: "What did I book last time?", isBuiltIn: true },
  { key: "scrape_website", name: "Scrape Website", description: "Reads a website's contents for the assistant", category: "EXTRACTION", method: "POST", examplePrompt: "Check their pricing page for me.", isBuiltIn: true },
  { key: "search_the_web", name: "Search The Web", description: "Searches the web to answer caller questions", category: "EXTRACTION", method: "POST", examplePrompt: "What are your hours on weekends?", isBuiltIn: true },
  { key: "self_schedule", name: "Self Schedule", description: "Schedules a callback at a later time", category: "PLATFORM", method: "POST", examplePrompt: "Actually, call me back tomorrow at 3.", isBuiltIn: true },
  { key: "send_email", name: "Send Email", description: "Sends an email to the contact", category: "PLATFORM", method: "POST", examplePrompt: "Can you email me a confirmation?", isBuiltIn: true },
  { key: "update_appointment_details", name: "Update Appointment Details", description: "Changes or reschedules an appointment", category: "PLATFORM", method: "POST", examplePrompt: "Can we move it to Friday?", isBuiltIn: true },
  { key: "update_user_details", name: "Update User Details", description: "Saves verified contact info to your CRM", category: "PLATFORM", method: "POST", examplePrompt: "My email is sarah@example.com.", isBuiltIn: true },
  { key: "remove_tag", name: "Remove Tag", description: "Removes a tag from the contact's record", category: "REMOVE_TAG", method: "POST", examplePrompt: "This lead is no longer interested.", isBuiltIn: true },
  { key: "search_inventory", name: "Search Inventory", description: "Busca propiedades disponibles en el catálogo por tipo, zona, habitaciones o precio", category: "PLATFORM", method: "POST", examplePrompt: "¿Qué apartamentos de 3 habitaciones tienen en Naco?", isBuiltIn: true },
  { key: "send_property_photos", name: "Send Property Photos", description: "Envía las fotos de una propiedad del catálogo al contacto", category: "PLATFORM", method: "POST", examplePrompt: "¿Me puedes mandar fotos de esa propiedad?", isBuiltIn: true },
  { key: "send_property_location", name: "Send Property Location", description: "Envía el pin de ubicación de una propiedad del catálogo al contacto por WhatsApp", category: "PLATFORM", method: "POST", examplePrompt: "¿Me mandas la ubicación del apartamento?", isBuiltIn: true },
];

/** Crea en el workspace las herramientas pre-hechas que falten. Sin chequeo de sesión: el llamador debe haber validado el workspace. */
export async function ensureBuiltInToolsFor(workspaceId: string): Promise<void> {
  const existing = await prisma.agentTool.findMany({ where: { workspaceId, isBuiltIn: true }, select: { key: true } });
  const existingKeys = new Set(existing.map((t) => t.key));
  const missing = BUILT_IN_TOOLS.filter((t) => !existingKeys.has(t.key));
  if (missing.length) {
    await prisma.agentTool.createMany({ data: missing.map((t) => ({ ...t, workspaceId })), skipDuplicates: true });
  }
}
