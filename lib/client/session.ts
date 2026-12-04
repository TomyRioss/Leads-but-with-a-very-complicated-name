"use client";

import { useLayoutEffect, useState } from "react";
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

// ponytail: per-tab in-memory cache. 15 s TTL bounds staleness (credits changed in another tab, login in another tab).
const ttlMs = 15_000;
let entry: { at: number; value: Promise<SessionResult>; resolved?: SessionResult } | null = null;

async function fetchSession(): Promise<SessionResult> {
  const response = await fetch("/api/auth/me", { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  const user: SessionUser | null = payload.user ?? null;
  // Only a definitive answer (signed in, or signed out) moves Leadtita's local history; server errors leave it alone.
  if (response.ok || response.status === 401) {
    syncHistoryOwner(user ? String(user.id) : null);
    setOwner(user ? String(user.id) : null); // caché SWR de Lead Suite: aislada por usuario
  }
  return { ok: response.ok, user, memberships: user ? readMemberships(payload) : [], support: user && payload.support ? (payload.support as SupportInfo) : null, error: payload.error };
}

/** Single shared /api/auth/me per tab: concurrent callers share one request; result reused for 15 s. */
export function getSession(): Promise<SessionResult> {
  if (!entry || Date.now() - entry.at > ttlMs) {
    const value = fetchSession();
    entry = { at: Date.now(), value };
    // Errors and signed-out results are never reused.
    value.then((result) => {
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

/**
 * Sidebar user ({ email, credits }) seeded from the cached session. The cache is read after hydration (before paint),
 * never during render: the server renders the skeleton, so reading it in render broke hydration.
 */
export function useCachedSidebarUser() {
  const state = useState<{ email: string; credits: number } | null>(null);
  const setUser = state[1];
  useLayoutEffect(() => {
    const cached = peekSessionUser();
    if (cached) setUser({ email: String(cached.email), credits: Number(cached.credits) || 0 });
  }, [setUser]);
  return state;
}

/** Call on login, logout, or any account change. */
export function invalidateSession() {
  entry = null;
  clearAll(); // logout/login/cambio de cuenta: nada cacheado en Lead Suite sobrevive
}

/** Keep the cached session in step after a server response reports new credits. */
export function setSessionCredits(credits: number) {
  if (!entry) return;
  const previous = entry.value;
  const resolved = entry.resolved?.user ? { ...entry.resolved, user: { ...entry.resolved.user, credits } } : entry.resolved;
  entry = { at: entry.at, resolved, value: previous.then((result) => result.user ? { ...result, user: { ...result.user, credits } } : result) };
}
