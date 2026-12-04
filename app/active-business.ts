"use client";

import { useSyncExternalStore } from "react";
import type { Business } from "@/lib/workspace/types";

// Negocio activo del cliente: lista compartida entre montajes del sidebar y de las vistas que dependen del negocio.
// Módulo aparte para que las vistas lean el negocio activo sin importar todo el sidebar.

/** Se emite al cambiar o crear el negocio activo: el selector recarga la lista. */
export const ACTIVE_BUSINESS_EVENT = "leadta:active-business-changed";

export type BusinessList = { businesses: Business[]; activeId: string; /** false = sin plan pago (Starter lo habilita); ausente = desconocido. */ hasPaidPlan?: boolean; canCreateBusiness?: boolean };

// Lista de negocios compartida entre montajes del sidebar: navegar no la vuelve a pedir ni muestra el esqueleto.
// Se pide una vez por carga de página (antes se pinta la copia de sessionStorage) y otra solo con ACTIVE_BUSINESS_EVENT.
const BUSINESSES_KEY = "leadta.businesses";
let businessCache: BusinessList | null = null;
let businessesFetched = false;
const businessListeners = new Set<() => void>();

export function readBusinessCache() {
  if (!businessCache) {
    try { businessCache = JSON.parse(sessionStorage.getItem(BUSINESSES_KEY) ?? "null") as BusinessList | null; } catch { /* storage bloqueado o dato roto */ }
  }
  return businessCache;
}
export function writeBusinessCache(list: BusinessList | null) {
  businessCache = list;
  try { if (list) sessionStorage.setItem(BUSINESSES_KEY, JSON.stringify(list)); else sessionStorage.removeItem(BUSINESSES_KEY); } catch { /* storage bloqueado */ }
  businessListeners.forEach((listener) => listener());
}
/** GET /api/businesses a la caché compartida; false si falló. */
export function loadBusinesses() {
  return fetch("/api/businesses", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
    .then((payload: Partial<BusinessList>) => { writeBusinessCache({ businesses: payload.businesses ?? [], activeId: payload.activeId ?? "", hasPaidPlan: payload.hasPaidPlan, canCreateBusiness: payload.canCreateBusiness }); return true; })
    .catch(() => false);
}
export function subscribeBusinesses(listener: () => void) {
  businessListeners.add(listener);
  return () => { businessListeners.delete(listener); };
}
/** true una sola vez por carga de página: quien lo recibe pide la lista inicial. */
export function claimInitialBusinessesFetch() {
  if (businessesFetched) return false;
  businessesFetched = true;
  return true;
}

const serverActiveId = () => "";
const readActiveId = () => readBusinessCache()?.activeId ?? "";

/** Id del negocio activo ("" mientras no se conoce o si la cuenta no tiene). Cambia al activar otro negocio desde el selector. */
export function useActiveBusinessId(): string {
  return useSyncExternalStore(subscribeBusinesses, readActiveId, serverActiveId);
}

/**
 * El servidor respondió con otro negocio activo que el de la caché (p. ej. /explorar lo cambió al reclamar y la caché quedó vieja):
 * vuelve a pedir la lista. true = la caché ya apunta a ese negocio (los suscriptores se recargan solos con el id nuevo).
 */
export async function syncActiveBusiness(payloadBusinessId: string): Promise<boolean> {
  await loadBusinesses();
  return readBusinessCache()?.activeId === payloadBusinessId;
}

/** ¿La respuesta es del negocio activo? Sin id activo conocido o sin businessId en el payload no hay con qué descartarla. */
export function isForActiveBusiness(activeId: string, payloadBusinessId: unknown): boolean {
  return !activeId || typeof payloadBusinessId !== "string" || !payloadBusinessId || payloadBusinessId === activeId;
}
