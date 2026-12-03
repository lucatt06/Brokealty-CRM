/** Formas en que puede estar guardado el mismo número: 809-555-1234, 8095551234, +18095551234… */
export function phoneVariants(raw: string): string[] {
  const digits = raw.replace(/\D/g, "");
  const local = digits.replace(/^1(?=\d{10}$)/, "");
  return [...new Set([raw.trim(), digits, `+${digits}`, local, `1${local}`, `+1${local}`].filter(Boolean))];
}
