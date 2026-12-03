"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, X } from "lucide-react";

/**
 * Red de seguridad: si una acción falla y la pantalla no capturó el error, se muestra el motivo en un aviso
 * en lugar de que el botón "no haga nada". Los mensajes vienen de unwrap() (texto real para el usuario).
 */
export function ErrorToaster() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    const onRejection = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason;
      const text = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
      if (!text || /^(NEXT_|Abort|Load failed|Failed to fetch|cancel)/i.test(text)) return;
      ev.preventDefault();
      setMsg(/Server Components render|digest/i.test(text) ? "Ocurrió un error inesperado. Intenta de nuevo." : text);
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 7000);
    return () => clearTimeout(t);
  }, [msg]);

  return (
    <AnimatePresence>
      {msg && (
        <motion.div role="alert" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }}
          className="fixed bottom-4 right-4 z-[100] flex max-w-sm items-start gap-2 rounded-lg border border-red-200 bg-white px-3.5 py-3 shadow-lg">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
          <p className="flex-1 text-sm text-gray-800">{msg}</p>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setMsg(null)} className="text-gray-400 hover:text-gray-700"><X className="h-4 w-4" /></button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
