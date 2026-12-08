"use client";

import { useEffect, useState } from "react";
import { ACTIVE_BUSINESS_EVENT } from "@/app/active-business";
import { sidebarViewQuery } from "@/app/[locale]/leadtita/leads-sidebar-queries";
import { loadQuery } from "@/lib/client/use-swr";

// Progreso de los "Primeros pasos" del sidebar para el negocio activo, derivado de endpoints que ya existen (sin endpoints nuevos).
//   canal conectado   = GET /api/integrations/whatsapp/status (status "connected") o GET /api/integrations/google/status (features.gmail).
//                       Alcanza con que uno diga que sí: no espera al otro (el de WhatsApp consulta al worker y puede tardar).
//   leads contactados = GET /api/lead-suite/leads?view=contacted, solo con canal confirmado; la misma consulta de la sub-tab
//                       "Contactados" de Leadtita (caché compartido de use-swr.ts: no se pide dos veces).
// null = no se sabe (pedido fallido o lento): la UI no lo muestra como pendiente y se reintenta en la próxima navegación.
// Con los dos pasos hechos queda guardado por negocio y no se vuelve a pedir nada.

export type OnboardingProgress = { channel: boolean | null; contacted: boolean | null };

const TTL_MS = 60_000;
/** El status de WhatsApp pasa por el worker (timeout 10 s del lado del servidor): con 4 s se cortaba y el paso quedaba en false. */
const REQUEST_TIMEOUT_MS = 10_000;
const CONTACTED_KEY = "leadta:onboarding-contacted:";
const COMPLETE_KEY = "leadta:onboarding-complete:";
const STATUS_EVENTS = ["leadta:whatsapp-status", "leadta:google-status", ACTIVE_BUSINESS_EVENT];
const UNKNOWN: OnboardingProgress = { channel: null, contacted: null };
const COMPLETE: OnboardingProgress = { channel: true, contacted: true };

type Entry = { at: number; value: OnboardingProgress; inflight?: Promise<void> };
const cache = new Map<string, Entry>();

function readFlag(key: string) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
function writeFlag(key: string) {
  try { localStorage.setItem(key, "1"); } catch { /* almacenamiento bloqueado: se vuelve a pedir */ }
}

/** El cuerpo si respondió 2xx; null si falló o pasó el timeout. */
async function getJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return response.ok ? await response.json() as T : null;
  } catch {
    return null;
  }
}

/** true apenas un chequeo da true; false si todos respondieron que no; null si ninguno dio true y alguno falló. */
function anyTrue(checks: Promise<boolean | null>[]): Promise<boolean | null> {
  return new Promise((resolve) => {
    let pending = checks.length;
    let unknown = false;
    for (const check of checks) {
      void check.then((value) => {
        if (value === true) resolve(true);
        else if (value === null) unknown = true;
        pending -= 1;
        if (pending === 0) resolve(unknown ? null : false);
      });
    }
  });
}

function loadChannel(): Promise<boolean | null> {
  return anyTrue([
    getJson<{ status?: string }>("/api/integrations/whatsapp/status").then((body) => (body ? body.status === "connected" : null)),
    getJson<{ features?: { gmail?: boolean } }>("/api/integrations/google/status").then((body) => (body ? body.features?.gmail === true : null)),
  ]);
}

async function loadContacted(businessId: string): Promise<boolean | null> {
  if (readFlag(CONTACTED_KEY + businessId)) return true;
  const leads = await loadQuery(sidebarViewQuery("contacted"), businessId);
  if (!leads || !Array.isArray(leads.items)) return null;
  const contacted = leads.items.length > 0;
  if (contacted) writeFlag(CONTACTED_KEY + businessId);
  return contacted;
}

async function load(businessId: string): Promise<OnboardingProgress> {
  const channel = await loadChannel();
  // Sin canal confirmado el paso actual es el 2 igual: no hace falta pedir los contactados (sí se usa lo ya guardado).
  if (channel !== true) return { channel, contacted: channel === null ? null : readFlag(CONTACTED_KEY + businessId) };
  const contacted = await loadContacted(businessId);
  if (contacted) writeFlag(COMPLETE_KEY + businessId);
  return { channel, contacted };
}

function refresh(businessId: string, force: boolean): Promise<void> {
  const current = cache.get(businessId);
  if (current?.inflight) return current.inflight;
  if (!force && current && Date.now() - current.at < TTL_MS) return Promise.resolve();
  const inflight = load(businessId).then((value) => {
    // Con algo desconocido no queda como fresco: la próxima navegación lo vuelve a pedir.
    const known = value.channel !== null && value.contacted !== null;
    cache.set(businessId, { at: known ? Date.now() : 0, value });
  }, () => {
    cache.set(businessId, { at: 0, value: current?.value ?? UNKNOWN });
  });
  cache.set(businessId, { at: current?.at ?? 0, value: current?.value ?? UNKNOWN, inflight });
  void inflight.finally(() => { const entry = cache.get(businessId); if (entry?.inflight === inflight) delete entry.inflight; });
  return inflight;
}

/** Progreso del negocio activo; `enabled` false (sin sesión, sin negocio o sin rol de dueño) no pide nada. null = todavía no se sabe. */
export function useOnboardingProgress(businessId: string, enabled: boolean): OnboardingProgress {
  const [, bump] = useState(0);
  const complete = enabled && !!businessId && readFlag(COMPLETE_KEY + businessId);
  useEffect(() => {
    if (!enabled || !businessId || complete) return;
    let active = true;
    const run = (force: boolean) => { void refresh(businessId, force).then(() => { if (active) bump((n) => n + 1); }); };
    run(false);
    const onChange = () => run(true);
    for (const name of STATUS_EVENTS) window.addEventListener(name, onChange);
    return () => {
      active = false;
      for (const name of STATUS_EVENTS) window.removeEventListener(name, onChange);
    };
  }, [businessId, enabled, complete]);
  if (!enabled || !businessId) return UNKNOWN;
  if (complete) return COMPLETE;
  return cache.get(businessId)?.value ?? UNKNOWN;
}
