/**
 * Next llama a register() al arrancar el servidor (requiere `experimental.instrumentationHook` en
 * Next 14). Todo lo que usa módulos de Node (crypto, Prisma…) vive en instrumentation-node.ts y se
 * importa solo si el runtime es Node: así el bundle Edge no intenta resolverlo.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // El HTML del servidor debe formatear fechas en la misma zona que el navegador del usuario (RD);
    // si no, React detecta horas distintas al hidratar (errores #418/#425) y la página parpadea.
    // Se puede sobreescribir con la variable TZ.
    if (!process.env.TZ) process.env.TZ = "America/Santo_Domingo";
    const { startBackgroundWork } = await import("./instrumentation-node");
    startBackgroundWork();
  }
}
