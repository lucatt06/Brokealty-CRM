import { redirect } from "next/navigation";
import { ShieldOff } from "lucide-react";
import { getSessionUser } from "@/lib/auth/current-user";
import { ACCESS_ISSUE_MESSAGE, accessIssueForUser, getActiveWorkspace } from "@/lib/auth/active-workspace";
import { logout } from "@/app/actions/auth";

/**
 * Sesión válida pero sin workspace al que entrar (inmobiliaria suspendida o acceso
 * desactivado). Antes se redirigía a /login y el middleware devolvía a /dashboard: bucle.
 */
export default async function SinAccesoPage() {
  if (await getActiveWorkspace()) redirect("/dashboard");
  const user = await getSessionUser();
  const issue = user ? await accessIssueForUser(user.id) : null;
  const message = issue ? ACCESS_ISSUE_MESSAGE[issue] : "Tu sesión ya no es válida. Vuelve a iniciar sesión.";

  return (
    <div className="min-h-screen bg-[#F5F5F5] flex items-center justify-center p-4">
      <div className="bg-white border border-gray-200 rounded-xl p-8 max-w-md w-full text-center space-y-4">
        <div className="mx-auto h-12 w-12 rounded-full bg-amber-50 flex items-center justify-center">
          <ShieldOff className="h-6 w-6 text-amber-600" />
        </div>
        <h1 className="text-lg font-semibold text-gray-900">Sin acceso</h1>
        <p className="text-sm text-gray-600">{message}</p>
        <form action={logout}>
          <button type="submit" className="w-full rounded-lg bg-[#2563EB] text-white text-sm font-medium py-2.5 hover:bg-blue-700">
            Cerrar sesión
          </button>
        </form>
      </div>
    </div>
  );
}
