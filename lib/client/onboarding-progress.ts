"use client";

import { useEffect, useState } from "react";
import { ACTIVE_BUSINESS_EVENT } from "@/app/active-business";
import { sidebarViewQuery } from "@/app/[locale]/leadtita/leads-sidebar-queries";
import { loadQuery } from "@/lib/client/use-swr";

// Progreso de los "Primeros pasos" del sidebar, derivado de endpoints que ya existen (sin endpoints nuevos):
//   canal conectado  = GET /api/integrations/whatsapp/status (status "connected") o GET /api/integrations/google/status (features.gmail)
//   leads contactados = GET /api/lead-suite/leads?view=contacted (solo si ya hay un canal; una vez true queda guardado y no se vuelve a pedir).
//     Es la misma consulta de la sub-tab "Contactados" del panel: pasa por el caché compartido (use-swr.ts), así no se pide dos veces.
// Un solo pedido en vuelo por negocio y resultado reutilizado TTL_MS: navegar entre rutas no repite nada.

export type OnboardingProgress = { channel: boolean | null; contacted: boolean | null };

const TTL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 4000;
const DONE_KEY = "leadta:onboarding-contacted:";
const STATUS_EVENTS = ["leadta:whatsapp-status", "leadta:google-status", ACTIVE_BUSINESS_EVENT];

type Entry = { at: number; value: OnboardingProgress; inflight?: Promise<void> };
const cache = new Map<string, Entry>();

function readDone(businessId: string) {
  try { return localStorage.getItem(DONE_KEY + businessId) === "1"; } catch { return false; }
}
function writeDone(businessId: string) {
  try { localStorage.setItem(DONE_KEY + businessId, "1"); } catch { /* almacenamiento bloqueado: se vuelve a pedir */ }
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return response.ok ? await response.json() as T : null;
  } catch {
    return null;
  }
}

async function load(businessId: string): Promise<OnboardingProgress> {
  const [wa, google] = await Promise.all([
    getJson<{ status?: string }>("/api/integrations/whatsapp/status"),
    getJson<{ features?: { gmail?: boolean } }>("/api/integrations/google/status"),
  ]);
  const channel = wa?.status === "connected" || google?.features?.gmail === true;
  if (!channel) return { channel: false, contacted: false };
  if (readDone(businessId)) return { channel: true, contacted: true };
  const leads = await loadQuery(sidebarViewQuery("contacted"), businessId);
  const contacted = Array.isArray(leads?.items) && leads.items.length > 0;
  if (contacted) writeDone(businessId);
  return { channel: true, contacted };
}

function refresh(businessId: string, force: boolean): Promise<void> {
  const current = cache.get(businessId);
  if (current?.inflight) return current.inflight;
  if (!force && current && Date.now() - current.at < TTL_MS) return Promise.resolve();
  const inflight = load(businessId).then((value) => {
    cache.set(businessId, { at: Date.now(), value });
  }, () => {
    cache.set(businessId, { at: Date.now(), value: current?.value ?? { channel: null, contacted: null } });
  });
  cache.set(businessId, { at: current?.at ?? 0, value: current?.value ?? { channel: null, contacted: null }, inflight });
  void inflight.finally(() => { const entry = cache.get(businessId); if (entry?.inflight === inflight) delete entry.inflight; });
  return inflight;
}

/** Progreso del negocio activo; `enabled` false (sin sesión, sin negocio o sin rol de dueño) no pide nada. null = todavía no se sabe. */
export function useOnboardingProgress(businessId: string, enabled: boolean): OnboardingProgress {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!enabled || !businessId) return;
    let active = true;
    const run = (force: boolean) => { void refresh(businessId, force).then(() => { if (active) bump((n) => n + 1); }); };
    run(false);
    const onChange = () => run(true);
    for (const name of STATUS_EVENTS) window.addEventListener(name, onChange);
    return () => {
      active = false;
      for (const name of STATUS_EVENTS) window.removeEventListener(name, onChange);
    };
  }, [businessId, enabled]);
  if (!enabled || !businessId) return { channel: null, contacted: null };
  return cache.get(businessId)?.value ?? { channel: null, contacted: null };
}
