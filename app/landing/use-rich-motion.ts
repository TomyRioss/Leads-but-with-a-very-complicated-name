"use client";

import { useSyncExternalStore } from "react";

/**
 * Único caso que monta el fondo WebGL (WebThreads): pantalla >= md (48rem), mouse y sin reduced motion.
 * En el resto (mobile, táctil, reduce) no se muestran hilos (fondo plano): no se descarga ni corre el WebGL.
 */
const RICH_MOTION_QUERY = "(min-width: 48rem) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(RICH_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const getSnapshot = () => window.matchMedia(RICH_MOTION_QUERY).matches;
// SSR e hidratación: false (no monta nada); en cliente se decide después de hidratar, sin mismatch.
const getServerSnapshot = () => false;

export function useRichMotion() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
