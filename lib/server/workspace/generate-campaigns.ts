import "server-only";
import type { SalesCampaign } from "@/lib/workspace/types";
import type { ExploreLocale } from "@/lib/server/explore/ai";
import type { Outcome } from "@/lib/server/workspace/service";
import { runCampaigns } from "@/lib/server/explore/campaigns";
import type { BusinessScope } from "@/lib/business-scope";
import { rateLimited } from "@/lib/server/rate-limit";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { campaignRecord } from "@/lib/server/workspace/mapping";
import { createCampaign, getBusiness, listCampaigns } from "@/lib/server/workspace/repository";

// Una llamada de IA (paso 3 de /explorar) por negocio sin campañas; el costo lo registra exploreJson (feature "explore", step "campaigns").
const GENERATE_RATE = { max: 5, windowMs: 60 * 60_000 } as const;

type Generated = { campaigns: SalesCampaign[]; generated: boolean };

// ponytail: dedupe en memoria por instancia (cierra la carrera dentro de una instancia). Entre instancias, la relectura de
// generateOnce evita campañas duplicadas pero no la IA duplicada (<US$0.01 por choque). Mejora: lock en PocketBase.
const inFlight = new Map<string, Promise<Outcome<Generated>>>();

const fail = (status: number, code: string): { ok: false; status: number; code: string } => ({ ok: false, status, code });

/**
 * POST /api/sales-campaigns/generate: genera con IA las campañas de un negocio que no tiene ninguna (idempotente).
 * `userId` = dueño del negocio (las filas cuelgan de él); `actor` = scope de quien lo pidió, para la actividad del equipo.
 */
export async function generateCampaigns(userId: string, businessId: string, locale: ExploreLocale, actor?: BusinessScope): Promise<Outcome<Generated>> {
  // Registrado antes de cualquier lectura: un segundo pedido de esta instancia se suma al primero.
  const key = `${userId}:${businessId}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = generateOnce(userId, businessId, locale, actor);
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

async function generateOnce(userId: string, businessId: string, locale: ExploreLocale, actor?: BusinessScope): Promise<Outcome<Generated>> {
  const business = await getBusiness(userId, businessId);
  if (!business) return fail(404, "not_found");

  const existing = await listCampaigns(userId, businessId);
  if (existing.length > 0) return { ok: true, value: { campaigns: existing, generated: false } };

  if (rateLimited(`campaigns-generate:${userId}`, GENERATE_RATE.max, GENERATE_RATE.windowMs)) return fail(429, "rate_limited");

  let campaigns: Awaited<ReturnType<typeof runCampaigns>>;
  try {
    campaigns = await runCampaigns(
      { name: business.name, domain: business.domain, summary: business.summary, location: business.location, country: business.country },
      { headline: business.headline, valueProps: business.valueProps, buyerSearches: business.buyerSearches, competitors: business.competitors },
      locale,
    );
  } catch (error) {
    console.error("Campaigns generate failed", error instanceof Error ? error.message : "unknown");
    return fail(502, "generate_failed");
  }
  if (campaigns.length === 0) return fail(502, "generate_failed");

  // Otra instancia pudo crear campañas mientras corría la IA: se devuelven esas y no se crea nada (sin duplicados visibles).
  const raced = await listCampaigns(userId, businessId);
  if (raced.length > 0) return { ok: true, value: { campaigns: raced, generated: false } };

  const results = await Promise.allSettled(campaigns.map((campaign) => createCampaign(campaignRecord(userId, businessId, campaign, []))));
  if (results.every((result) => result.status === "rejected")) return fail(502, "generate_failed");
  const created = await listCampaigns(userId, businessId);
  if (actor) logTeamActivity(actor, "campaign_create", { targetType: "business", targetId: businessId, meta: { count: created.length, source: "generate" } });
  return { ok: true, value: { campaigns: created, generated: true } };
}
