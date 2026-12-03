/** Parte "cliente" de los errores de Server Actions (sin dependencias de servidor). Ver src/lib/action-error.ts. */
export type ActionFail = { __actionError: string };

export function isActionFail(v: unknown): v is ActionFail {
  return typeof v === "object" && v !== null && "__actionError" in v;
}

/** Devuelve el resultado de la acción o lanza un Error con el mensaje real para el usuario. */
export function unwrap<T>(v: T | ActionFail): T {
  if (isActionFail(v)) throw new Error(v.__actionError);
  return v;
}
