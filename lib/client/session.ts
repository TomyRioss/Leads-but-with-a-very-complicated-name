"use client";

import { useEffect, useSyncExternalStore } from "react";
import { ACTIVE_BUSINESS_EVENT } from "@/app/active-business";
import { syncHistoryOwner } from "@/lib/client/leadtita-history";
import { clearAll, setOwner } from "@/lib/client/swr-cache";

export type SessionUser = { id: string; email: string; credits: number; role?: string; [key: string]: unknown };
/** Negocio ajeno al que el usuario fue invitado (GET /api/auth/me). */
export type Membership = { businessId: string; businessName: string; role: "admin" | "seller" };
/** Modo Apoyo activo (GET /api/auth/me): el owner opera dentro de la cuenta de `user`. */
export type SupportInfo = { expiresAt: string; ownerEmail: string };
export type SessionResult = { ok: boolean; user: SessionUser | null; memberships: Membership[]; support?: SupportInfo | null; error?: string };

function readMemberships(payload: { memberships?: unknown; user?: { memberships?: unknown } | null }): Membership[] {
  const raw = payload.memberships ?? payload.user?.memberships;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Membership => Boolean(item) && typeof item.businessId === "string" && (item.role === "admin" || item.role === "seller"))
    .map((item) => ({ businessId: item.businessId, businessName: String(item.businessName ?? ""), role: item.role }));
}

// ponytail: per-tab in-memory cache, stale-while-revalidate. Within `ttlMs` getSession() reuses the shared request/result;
// after it the last known session keeps painting the sidebar while one background request refreshes it (focus, active business, credit changes).
const ttlMs = 60_000;
/** Un foco/visibilidad dentro de este tiempo desde la última respuesta no vuelve a pedir la sesión. */
const FOCUS_REFRESH_MS = 15_000;
let entry: { at: number; value: Promise<SessionResult>; resolved?: SessionResult; settled?: boolean } | null = null;
/** Última sesión con usuario conocida (puede estar vieja): la cuenta y los créditos del sidebar se pintan ya, sin esqueleto. */
let lastKnown: { email: string; credits: number } | null = null;
const listeners = new Set<() => void>();
/** Cuenta de la última respuesta definitiva de la sesión (null = sin sesión). `accountEpoch` sube cada vez que una cuenta conocida deja de serlo. */
let knownUserId: string | null = null;
let accountEpoch = 0;

/** Una cuenta conocida cambió por otra o se cerró: todo lo que una pantalla guardó en memoria de esa cuenta debe descartarse. */
function trackAccount(userId: string | null) {
  if (knownUserId !== null && userId !== knownUserId) {
    accountEpoch += 1;
    listeners.forEach((listener) => listener());
  }
  knownUserId = userId;
}

function setLastKnown(user: { email: string; credits: number } | null) {
  if (user?.email === lastKnown?.email && user?.credits === lastKnown?.credits) return;
  lastKnown = user;
  listeners.forEach((listener) => listener());
}
const toSidebarUser = (user: SessionUser) => ({ email: String(user.email), credits: Number(user.credits) || 0 });

async function fetchSession(): Promise<SessionResult> {
  const response = await fetch("/api/auth/me", { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  const user: SessionUser | null = payload.user ?? null;
  // Only a definitive answer (signed in, or signed out) moves Leadtita's local history; server errors leave it alone.
  if (response.ok || response.status === 401) {
    trackAccount(user ? String(user.id) : null);
    syncHistoryOwner(user ? String(user.id) : null);
    setOwner(user ? String(user.id) : null); // caché SWR de Lead Suite: aislada por usuario
    setLastKnown(user ? toSidebarUser(user) : null);
  }
  return { ok: response.ok, user, memberships: user ? readMemberships(payload) : [], support: user && payload.support ? (payload.support as SupportInfo) : null, error: payload.error };
}

/** Single shared /api/auth/me per tab: concurrent callers share one request; result reused for 60 s. */
export function getSession(): Promise<SessionResult> {
  if (!entry || Date.now() - entry.at > ttlMs) {
    const value = fetchSession();
    entry = { at: Date.now(), value };
    // Errors and signed-out results are never reused.
    value.then((result) => {
      if (entry?.value === value) entry.settled = true;
      if (!result.ok || !result.user) dropIfCurrent(value);
      else if (entry?.value === value) entry.resolved = result;
    }, () => dropIfCurrent(value));
  }
  return entry.value;
}

function dropIfCurrent(value: Promise<SessionResult>) {
  if (entry?.value === value) entry = null;
}

/** Signed-in user already resolved and fresh in this tab, for an instant first render; null otherwise. */
export function peekSessionUser(): SessionUser | null {
  if (!entry?.resolved || Date.now() - entry.at > ttlMs) return null;
  return entry.resolved.user;
}

/** Pide la sesión de nuevo ya (créditos o negocio activo cambiaron). Los pedidos en vuelo se comparten; lo último conocido se sigue mostrando. */
export function refreshSession(): Promise<SessionResult> {
  if (entry && !entry.settled) return entry.value; // ya hay uno en vuelo: se comparte
  entry = null;
  return getSession();
}

/** Al volver el foco: revalida solo si la última respuesta ya tiene más de FOCUS_REFRESH_MS (sin sesión conocida no hace nada). */
export function revalidateSession(): Promise<SessionResult> | null {
  if (!lastKnown || (entry && Date.now() - entry.at < FOCUS_REFRESH_MS)) return null;
  return refreshSession();
}

const subscribeSession = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const readAccountEpoch = () => accountEpoch;
const readSidebarUser = () => lastKnown;
const serverSidebarUser = () => null;

/**
 * Sidebar user ({ email, credits }) from the shared session store. useSyncExternalStore keeps the server/hydration
 * render on the skeleton (null) and paints the last known user right after, before paint; credit changes update it live.
 */
export function useSidebarUser() {
  return useSyncExternalStore(subscribeSession, readSidebarUser, serverSidebarUser);
}

/**
 * Número que cambia cuando la cuenta de esta pestaña cambia o se cierra (otra pestaña inició sesión con otra cuenta, logout).
 * Usarlo como `key` de una pantalla con estado en memoria por cuenta (el chat de Leadtita) la remonta vacía.
 */
export function useAccountEpoch() {
  return useSyncExternalStore(subscribeSession, readAccountEpoch, () => 0);
}

/** Mientras el sidebar está montado: revalida al volver el foco/visibilidad y al cambiar de negocio activo (los créditos son del negocio). */
export function useSessionRevalidation(onResult: (result: SessionResult) => void) {
  useEffect(() => {
    const check = (force: boolean) => { void (force ? refreshSession() : revalidateSession())?.then(onResult).catch(() => undefined); };
    const onFocus = () => { if (document.visibilityState === "visible") check(false); };
    const onBusiness = () => check(true);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener(ACTIVE_BUSINESS_EVENT, onBusiness);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener(ACTIVE_BUSINESS_EVENT, onBusiness);
    };
  }, [onResult]);
}

// Plan activo del pill de créditos: una sola /api/subscriptions por pestaña mientras esté fresco; se muestra lo último conocido al navegar.
type PlanCache = { name: string; at: number } | null;
let planCache: PlanCache = null;
let planRequest: Promise<void> | null = null;
const planServer = () => "";
const readPlan = () => planCache?.name ?? "";

/** Pide el plan si no está fresco ni en vuelo (60 s); `force` lo pide ya. Sin abortar: llena la caché aunque el sidebar se desmonte. */
export function loadPlanName(force = false): void {
  if (planRequest || (!force && planCache && Date.now() - planCache.at < ttlMs)) return;
  planRequest = fetch("/api/subscriptions", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((payload: { subscription?: { planName: string; status: string } | null } | null) => {
      if (!payload) return; // error: se conserva lo último conocido
      planCache = { name: payload.subscription?.status === "authorized" ? payload.subscription.planName : "", at: Date.now() };
      listeners.forEach((listener) => listener());
    })
    .catch(() => undefined)
    .finally(() => { planRequest = null; });
}

/** Nombre del plan pago vigente ("" sin plan o mientras se desconoce). */
export function usePlanName() {
  return useSyncExternalStore(subscribeSession, readPlan, planServer);
}

/** Olvida el plan (compra, cancelación, cuenta distinta): el próximo loadPlanName lo vuelve a pedir. */
export function resetPlanName() {
  planCache = null;
  listeners.forEach((listener) => listener());
}

/** Call on login, logout, or any account change. */
export function invalidateSession() {
  trackAccount(null);
  syncHistoryOwner(null); // el historial de Leadtita de esta cuenta no sobrevive a un logout/cambio de cuenta
  entry = null;
  resetPlanName();
  setLastKnown(null);
  clearAll(); // logout/login/cambio de cuenta: nada cacheado en Lead Suite sobrevive
}

/** Keep the cached session in step after a server response reports new credits. */
export function setSessionCredits(credits: number) {
  if (lastKnown) setLastKnown({ ...lastKnown, credits });
  if (!entry) return;
  const previous = entry.value;
  const resolved = entry.resolved?.user ? { ...entry.resolved, user: { ...entry.resolved.user, credits } } : entry.resolved;
  entry = { at: entry.at, resolved, settled: entry.settled, value: previous.then((result) => result.user ? { ...result, user: { ...result.user, credits } } : result) };
}
