"use client";

// Hook stale-while-revalidate sobre lib/client/swr-cache.ts. Clave = negocio activo + nombre + parámetros (el usuario lo aporta el caché).
// Muestra al instante lo cacheado y lo revalida en segundo plano; nunca cancela peticiones: una respuesta tardía queda guardada en SU clave.
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { ACTIVE_BUSINESS_EVENT, useActiveBusinessId } from "@/app/active-business";
import { getSession } from "@/lib/client/session";
import {
  FetchError, getMeta, getOwner, isAdoptable, isInflight, markStale, mutateEntry, readEntry, revalidate, subscribe, waitInflight,
} from "@/lib/client/swr-cache";

export { FetchError };

/** Mientras no pase este tiempo desde que se guardó, volver a una pestaña/rango/página no pide nada. */
export const FRESH_MS = 30_000;
/** Al montar la vista se revalida todo lo que tenga más de esto (se ve al instante lo cacheado). */
export const MOUNT_FRESH_MS = 2_000;

export type Query<T> = {
  /** Nombre del recurso ("dashboard", "leads", ...). */
  name: string;
  /** Parámetros que distinguen una respuesta de otra (rango, página, filtro). Nunca timestamps. */
  params: string;
  fetcher: () => Promise<T>;
};

/** Dueño confirmado por la sesión compartida de la pestaña (un solo /api/auth/me). */
const sessionOwner = () => getSession().then((session) => (session.user ? String(session.user.id) : null));

const keyOf = (business: string, name: string, params: string) => `${business}|${name}|${params}`;

/** GET JSON; rechaza con FetchError (mensaje del servidor + status) si la respuesta no es válida. */
export async function fetchJson<T>(url: string, opts: { validate?: (body: T) => boolean; fallback?: string } = {}): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !body || (opts.validate && !opts.validate(body))) throw new FetchError(body?.error || opts.fallback || "error", response.status);
  return body;
}

/** Marca todo lo cacheado como viejo: lo que esté a la vista se revalida y el resto al abrirse. Llamar tras cualquier mutación. */
export function invalidateLeadSuite() {
  markStale();
}

// El cambio de negocio invalida todo: las claves ya están separadas por negocio, esto fuerza revalidar lo que se vuelva a mostrar.
let businessListener = false;
function listenBusinessChanges() {
  if (businessListener || typeof window === "undefined") return;
  businessListener = true;
  window.addEventListener(ACTIVE_BUSINESS_EVENT, () => markStale());
}

/** Respuesta del servidor a las claves donde debe guardarse: la de su negocio y, si el cliente aún no lo sabía, también la pedida. */
function targetKeys(query: { name: string; params: string }, business: string, data: unknown) {
  const responseBusiness = typeof (data as { businessId?: unknown } | null)?.businessId === "string" ? (data as { businessId: string }).businessId : "";
  if (!responseBusiness) return [keyOf(business, query.name, query.params)];
  const keys = [keyOf(responseBusiness, query.name, query.params)];
  if (!business) keys.push(keyOf("", query.name, query.params));
  return keys;
}

type Options = { enabled?: boolean; reloadKey?: number; maxAgeMs?: number };

export type SwrResult<T> = {
  data: T | undefined;
  /** Error de la última petición solo si no hay dato que mostrar. */
  error: { message: string; status: number } | null;
  /** Sin dato todavía (primera carga de esta clave). */
  loading: boolean;
  validating: boolean;
  /** Pide de nuevo ya (aunque esté fresco); `fetcher` opcional reemplaza al de la consulta solo esta vez. */
  refresh: (fetcher?: () => Promise<T>) => void;
  /** Cambia el dato cacheado al instante (actualización optimista); el siguiente refresh lo reconcilia. */
  mutate: (update: (data: T) => T) => void;
};

export function useSwr<T>(query: Query<T>, { enabled = true, reloadKey = 0, maxAgeMs = FRESH_MS }: Options = {}): SwrResult<T> {
  const business = useActiveBusinessId();
  const owner = useSyncExternalStore(subscribe, getOwner, () => null);
  const key = keyOf(business, query.name, query.params);
  const entry = useSyncExternalStore(subscribe, () => readEntry<T>(key), () => undefined);
  const meta = useSyncExternalStore(subscribe, () => getMeta(key), () => getMeta(""));
  const fetcherRef = useRef(query.fetcher);
  useEffect(() => { fetcherRef.current = query.fetcher; });
  const mountedRef = useRef(false);
  const { name, params } = query;

  useEffect(listenBusinessChanges, []);
  // El dueño del caché sale de la misma sesión compartida de la pestaña (un solo /api/auth/me).
  useEffect(() => { void getSession().catch(() => undefined); }, []);

  const start = useCallback((fetcher: () => Promise<T>) => {
    const keysFor = (data: T) => targetKeys({ name, params }, business, data);
    const alternate = keyOf("", name, params);
    // Cold start: la petición pedida con negocio aún desconocido es válida para el negocio que llega después; no se repite.
    // Si hubo una invalidación (p. ej. cambio de negocio) después de salir, ya no vale y se pide de nuevo.
    if (business && isAdoptable(alternate)) {
      void waitInflight(alternate).then(() => { if (!readEntry(key)) void revalidate(key, fetcher, keysFor, sessionOwner); });
      return;
    }
    void revalidate(key, fetcher, keysFor, sessionOwner);
  }, [key, business, name, params]);

  const entryAt = entry?.at;
  useEffect(() => {
    // "Primera vez" = al montar la vista, aunque la pestaña esté oculta: una pestaña perezosa precargada no se vuelve a pedir al abrirla.
    const first = !mountedRef.current;
    mountedRef.current = true;
    if (!enabled) return;
    const current = readEntry<T>(key);
    if (current && Date.now() - current.at < (first ? MOUNT_FRESH_MS : maxAgeMs)) return;
    start(() => fetcherRef.current());
  }, [enabled, owner, key, reloadKey, entryAt, maxAgeMs, start]);

  const refresh = useCallback((fetcher?: () => Promise<T>) => start(fetcher ?? (() => fetcherRef.current())), [start]);
  const mutate = useCallback((update: (data: T) => T) => mutateEntry<T>(key, update), [key]);

  return {
    data: entry?.data,
    error: entry ? null : meta.error,
    loading: !entry && !meta.error,
    validating: meta.validating,
    refresh,
    mutate,
  };
}

/** Precarga una consulta del negocio dado si no está fresca ni en vuelo (pestañas vecinas). No hace nada sin sesión confirmada. */
export function prefetch<T>(query: Query<T>, business: string, maxAgeMs = FRESH_MS) {
  if (!getOwner()) return;
  const key = keyOf(business, query.name, query.params);
  const current = readEntry<T>(key);
  if ((current && Date.now() - current.at < maxAgeMs) || isInflight(key)) return;
  void revalidate(key, query.fetcher, (data) => targetKeys(query, business, data), sessionOwner);
}

/**
 * Datos de una consulta reutilizando el caché: fresca o en vuelo no vuelve a pedir; si no, la pide una sola vez (compartida con quien la muestre).
 * Sin sesión confirmada todavía el caché no guarda nada: pide directo, sin cachear.
 */
export async function loadQuery<T>(query: Query<T>, business: string, maxAgeMs = FRESH_MS): Promise<T | undefined> {
  if (!getOwner()) return query.fetcher().catch(() => undefined);
  const key = keyOf(business, query.name, query.params);
  const current = readEntry<T>(key);
  if (!current || Date.now() - current.at >= maxAgeMs) await revalidate(key, query.fetcher, (data) => targetKeys(query, business, data), sessionOwner);
  else return current.data;
  return readEntry<T>(key)?.data;
}
