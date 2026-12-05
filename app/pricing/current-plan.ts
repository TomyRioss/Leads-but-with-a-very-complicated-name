"use client";

import { useSyncExternalStore } from "react";
import { getSession, loadPlanName, resetPlanName } from "@/lib/client/session";

// Current plan: the last known value paints instantly (sessionStorage), then one lookup shared by every consumer on the
// page refreshes it. A purchase or cancel resets both so nothing shows stale state. ponytail: not keyed by user; the refresh corrects it within one request.
const PLAN_CACHE = "leadta-current-plan";
let request: Promise<string | null> | null = null;
let known: string | null | undefined; // last looked-up value; covers browsers where sessionStorage is unavailable
const listeners = new Set<() => void>();

function cachedPlan(): string | null {
  try { return sessionStorage.getItem(PLAN_CACHE) || null; } catch { return null; }
}

function load() {
  // Sin sesión no se pide /api/subscriptions (daría 401 y un error rojo en consola); getSession comparte su /api/auth/me con el resto de la página.
  request ??= getSession()
    .then((session) => (!session.ok ? undefined : session.user ? fetch("/api/subscriptions", { cache: "no-store" }) : null))
    .then((response) => (response === null ? { subscription: null } : response && (response.ok || response.status === 401) ? response.json().catch(() => null) : undefined))
    .then((payload: { subscription?: { planId?: string } | null } | null | undefined) => {
      if (payload === undefined) return cachedPlan(); // server error: keep what we knew
      const planId = payload?.subscription?.planId ?? null;
      known = planId;
      try { sessionStorage.setItem(PLAN_CACHE, planId ?? ""); } catch { /* private mode: no cache */ }
      return planId;
    })
    .catch(() => cachedPlan())
    .finally(() => { request = null; }); // concurrent consumers share it; the next visit asks again
  return request;
}

/** Forget the stored plan and make every mounted consumer ask again. */
export function resetCurrentPlan() {
  request = null;
  known = undefined;
  try { sessionStorage.removeItem(PLAN_CACHE); } catch { /* private mode: no cache */ }
  listeners.forEach((onChange) => { load().then(onChange); });
  resetPlanName(); // pill de créditos del sidebar
  loadPlanName(true);
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  load().then(() => { if (listeners.has(onChange)) onChange(); });
  return () => { listeners.delete(onChange); };
}

const getSnapshot = () => (known !== undefined ? known : cachedPlan());
const getServerSnapshot = () => null; // hydrates as "unknown", then paints the cached value

/** Leadta plan id of the user's live subscription, null without one (or while unknown). */
export function useCurrentPlan() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
