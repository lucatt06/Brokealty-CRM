import { prisma } from "@/lib/prisma";

export const DEFAULT_TIMEZONE = "America/Santo_Domingo" as const;

const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;

/** Minutos que la zona `tz` está adelantada respecto a UTC en el instante `at`. */
function offsetMinutes(at: Date, tz: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/**
 * Convierte la fecha que llega de un formulario a un Date. Los `<input type="datetime-local">` envían
 * hora "de pared" sin zona ("2026-12-04T10:00"); el servidor corre en UTC, así que sin esto una cita
 * a las 10:00 se guardaría a las 6:00 hora de RD. Las cadenas con zona (Z / ±hh:mm) se respetan tal cual.
 */
export function parseInTimezone(value: string, tz: string = DEFAULT_TIMEZONE): Date {
  const s = value.trim();
  if (HAS_OFFSET.test(s) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return new Date(s);
  const naiveUtc = new Date(s + "Z");
  if (isNaN(naiveUtc.getTime())) return naiveUtc;
  const first = new Date(naiveUtc.getTime() - offsetMinutes(naiveUtc, tz) * 60000);
  // segunda pasada por si el desfase cambia en ese instante (horario de verano)
  return new Date(naiveUtc.getTime() - offsetMinutes(first, tz) * 60000);
}

/**
 * Inicio y fin (exclusivo) del día de hoy en la zona `tz`. El servidor corre en UTC: sin esto,
 * después de las 8 pm en RD "hoy" ya sería mañana.
 */
export function dayBoundsIn(tz: string = DEFAULT_TIMEZONE, at: Date = new Date()): { start: Date; end: Date } {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  const start = parseInTimezone(`${ymd}T00:00`, tz);
  const next = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10) + 1));
  const end = parseInTimezone(`${next.toISOString().slice(0, 10)}T00:00`, tz);
  return { start, end };
}

export async function workspaceTimezone(workspaceId: string): Promise<string> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } });
  return ws?.timezone || DEFAULT_TIMEZONE;
}

/** `parseInTimezone` con la zona horaria configurada en el workspace. */
export async function parseWorkspaceDate(value: string, workspaceId: string): Promise<Date> {
  if (HAS_OFFSET.test(value.trim())) return new Date(value);
  return parseInTimezone(value, await workspaceTimezone(workspaceId));
}
