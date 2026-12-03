import { AuthError } from "@/lib/auth/guards";
import type { ActionFail } from "@/lib/action-result";
export { unwrap, isActionFail, type ActionFail } from "@/lib/action-result";

/**
 * Errores de Server Actions visibles para el usuario.
 *
 * En producción Next.js reemplaza el mensaje de cualquier error lanzado por una Server Action por un texto genérico
 * en inglés ("An error occurred in the Server Components render…"). Para que el usuario lea el motivo real
 * ("Esta venta requiere una Debida Diligencia aprobada"), las acciones lanzan UserError, `safeAction` lo convierte
 * en un valor `{ __actionError }` y el cliente lo vuelve a lanzar con `unwrap()` — así los try/catch existentes
 * siguen mostrando `e.message`. Cualquier otro error se registra en el servidor y se muestra un mensaje genérico en español.
 */
export class UserError extends Error {}

const isFrameworkSignal = (e: unknown) =>
  typeof e === "object" && e !== null && "digest" in e && typeof (e as { digest?: unknown }).digest === "string" && (e as { digest: string }).digest.startsWith("NEXT_");

export async function safeAction<T>(fn: () => Promise<T>): Promise<T | ActionFail> {
  try {
    return await fn();
  } catch (e) {
    if (isFrameworkSignal(e)) throw e; // redirect() / notFound() deben seguir su curso
    if (e instanceof UserError || e instanceof AuthError) return { __actionError: e.message };
    console.error("[action] error inesperado:", e);
    return { __actionError: "Ocurrió un error inesperado. Intenta de nuevo." };
  }
}
