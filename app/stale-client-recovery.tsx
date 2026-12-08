"use client";

import { useEffect } from "react";

const KEY = "leadta:stale-reload";
const STALE = /ChunkLoadError|Loading chunk [\w-]+ failed|Failed to load chunk|Failed to fetch dynamically imported module|error loading dynamically imported module/i;

/** Tras un deploy, una pestaña abierta con el cliente viejo falla al pedir chunks que ya no existen y queda sin responder hasta recargar. Recarga una sola vez por minuto. */
export function StaleClientRecovery() {
  useEffect(() => {
    function recover(reason: unknown) {
      const text = reason instanceof Error ? `${reason.name} ${reason.message}` : String(reason ?? "");
      if (!STALE.test(text)) return;
      try {
        const last = Number(sessionStorage.getItem(KEY) ?? 0);
        if (Date.now() - last < 60_000) return;
        sessionStorage.setItem(KEY, String(Date.now()));
      } catch {
        return;
      }
      window.location.reload();
    }
    const onError = (event: ErrorEvent) => recover(event.error ?? event.message);
    const onRejection = (event: PromiseRejectionEvent) => recover(event.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
