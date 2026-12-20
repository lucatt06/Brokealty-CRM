import { parseInTimezone } from "@/lib/dates";
import type { BusinessHours } from "./profile";

const DAY_MS = 86_400_000;

function localParts(at: Date, tz: string) {
  const f = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(at).map((p) => [p.type, p.value])
  );
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(f.weekday);
  return { dow, ymd: `${f.year}-${f.month}-${f.day}`, minutes: +f.hour * 60 + +f.minute };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Si `at` cae dentro del horario de atención devuelve `at`; si no, el próximo instante en que el horario abre.
 * Evita mandar seguimientos de madrugada o en días no permitidos.
 */
export function nextAllowedTime(at: Date, tz: string, hours: BusinessHours): Date {
  if (!hours.enabled || !hours.days.length) return at;
  const start = toMinutes(hours.start);
  const end = toMinutes(hours.end);
  if (end <= start) return at;

  const p = localParts(at, tz);
  if (hours.days.includes(p.dow) && p.minutes >= start && p.minutes < end) return at;

  // Hoy todavía no abrió: abre hoy a la hora de inicio.
  if (hours.days.includes(p.dow) && p.minutes < start) return parseInTimezone(`${p.ymd}T${hours.start}`, tz);

  // Cualquier otro caso: primer día permitido a partir de mañana, a la hora de inicio.
  for (let i = 1; i <= 8; i++) {
    const probe = new Date(at.getTime() + i * DAY_MS);
    const q = localParts(probe, tz);
    if (hours.days.includes(q.dow)) return parseInTimezone(`${q.ymd}T${hours.start}`, tz);
  }
  return at;
}
