export const RECUR_FREQS = ["DIARIO", "SEMANAL", "MENSUAL", "ANUAL"] as const;
export const RECUR_ENDS = ["NUNCA", "FECHA", "OCURRENCIAS"] as const;

export type TaskRecurrence = {
  freq: (typeof RECUR_FREQS)[number];
  interval: number;
  /** Días de la semana para SEMANAL: 0=Dom … 6=Sáb */
  days: number[];
  ends: (typeof RECUR_ENDS)[number];
  endDate?: string | null;
  /** Repeticiones que faltan por crear (solo con ends = OCURRENCIAS). */
  remaining?: number | null;
};

/** Valida lo que llega del cliente; devuelve null si no es una regla válida. */
export function parseRecurrence(raw: unknown): TaskRecurrence | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const freq = RECUR_FREQS.find((f) => f === r.freq);
  const ends = RECUR_ENDS.find((e) => e === r.ends) ?? "NUNCA";
  if (!freq) return null;
  const interval = Math.min(Math.max(Math.floor(Number(r.interval) || 1), 1), 365);
  const days = Array.isArray(r.days) ? [...new Set(r.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  const endDate = ends === "FECHA" && typeof r.endDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.endDate) ? r.endDate.slice(0, 10) : null;
  const remaining = ends === "OCURRENCIAS" ? Math.min(Math.max(Math.floor(Number(r.remaining) || 1), 0), 1000) : null;
  if (ends === "FECHA" && !endDate) return null;
  return { freq, interval, days: freq === "SEMANAL" && days.length ? days : [], ends, endDate, remaining };
}

/** Próxima fecha a partir de `from` según la regla. */
export function nextOccurrence(from: Date, r: TaskRecurrence): Date {
  const d = new Date(from);
  switch (r.freq) {
    case "DIARIO":
      d.setDate(d.getDate() + r.interval);
      return d;
    case "SEMANAL": {
      const days = r.days.length ? r.days : [from.getDay()];
      for (let i = 1; i <= 7; i++) {
        const c = new Date(from);
        c.setDate(c.getDate() + i);
        if (days.includes(c.getDay())) {
          // pasar del sábado al domingo es cambiar de semana: salta las semanas del intervalo
          if (c.getDay() <= from.getDay()) c.setDate(c.getDate() + 7 * (r.interval - 1));
          return c;
        }
      }
      d.setDate(d.getDate() + 7 * r.interval);
      return d;
    }
    case "MENSUAL":
      d.setMonth(d.getMonth() + r.interval);
      return d;
    case "ANUAL":
      d.setFullYear(d.getFullYear() + r.interval);
      return d;
  }
}

/** Siguiente fecha y regla actualizada, o null si la serie terminó. */
export function advance(from: Date, r: TaskRecurrence): { dueAt: Date; recurrence: TaskRecurrence } | null {
  if (r.ends === "OCURRENCIAS" && (r.remaining ?? 0) <= 0) return null;
  const dueAt = nextOccurrence(from, r);
  if (r.ends === "FECHA" && r.endDate && dueAt.toISOString().slice(0, 10) > r.endDate) return null;
  return { dueAt, recurrence: r.ends === "OCURRENCIAS" ? { ...r, remaining: (r.remaining ?? 1) - 1 } : r };
}
