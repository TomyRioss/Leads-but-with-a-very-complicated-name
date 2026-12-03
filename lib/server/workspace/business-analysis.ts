import "server-only";
import type { Business, BusinessAnalysis, SalesCampaign } from "@/lib/workspace/types";
import { exploreJson, languageRule, objectSchema, UNTRUSTED_RULE, type ExploreLocale, type ReasoningEffort } from "@/lib/server/explore/ai";
import { readAiCache, writeAiCache } from "@/lib/server/ai-cache";
import { rateLimited } from "@/lib/server/rate-limit";
import { ANALYSIS_LIMITS, ANALYSIS_VERSION, analysisPoints, toBusinessAnalysis } from "@/lib/server/workspace/mapping";
import { getBusiness, getBusinessAnalysis, listCampaigns, saveBusinessAnalysis } from "@/lib/server/workspace/repository";
import type { Outcome } from "@/lib/server/workspace/service";

// Una llamada de IA por negocio (el costo lo registra exploreJson: feature "explore", step "analysis"). El cliente la pide solo cuando el
// negocio no tiene análisis. El resultado se guarda en businesses.campaign_analysis; si ese guardado no persiste (migración 1796400000 sin
// aplicar) queda en ai_cache por negocio + versión. Las visitas siguientes lo leen sin IA; solo "regenerate" vuelve a llamar.
// Un análisis guardado con otra ANALYSIS_VERSION (o sin versión: prompt viejo) cuenta como inexistente y se regenera solo.
// Regenerar tiene tope bajo; la generación automática (1 por negocio) tiene otro tope, más holgado, para no bloquearla.
const REGENERATE_RATE = { max: 10, windowMs: 60 * 60_000 } as const;
const AUTO_RATE = { max: 60, windowMs: 60 * 60_000 } as const;
export const ANALYSIS_CACHE_VERSION = `v${ANALYSIS_VERSION}`; // la versión del contenido también separa las claves de ai_cache
const ANALYSIS_CACHE_TTL_DAYS = 30;
const EFFORT: ReasoningEffort = "medium";
const MAX_CAMPAIGNS_IN_PROMPT = 6;

type Result = { analysis: BusinessAnalysis; generated: boolean };

const pointSchema = objectSchema({
  title: { type: "string", maxLength: ANALYSIS_LIMITS.title },
  detail: { type: "string", maxLength: ANALYSIS_LIMITS.detail },
});
const schema = objectSchema({
  differentials: { type: "array", maxItems: ANALYSIS_LIMITS.points, items: pointSchema },
  strengths: { type: "array", maxItems: ANALYSIS_LIMITS.points, items: pointSchema },
});

const fail = (status: number, code: string): { ok: false; status: number; code: string } => ({ ok: false, status, code });

// ponytail: dedupe en memoria por instancia (mismo criterio que generate-campaigns); entre instancias el choque cuesta una llamada de IA.
const inFlight = new Map<string, Promise<Outcome<Result>>>();

const cacheKey = (userId: string, businessId: string) => `${ANALYSIS_CACHE_VERSION}:${userId}:${businessId}`;

/** Análisis ya generado: el guardado en el negocio o, si no persistió, el de ai_cache. null = nunca se generó. */
async function savedAnalysis(userId: string, businessId: string, stored: BusinessAnalysis | null): Promise<BusinessAnalysis | null> {
  if (stored) return stored;
  return toBusinessAnalysis(await readAiCache<unknown>("analysis", cacheKey(userId, businessId)));
}

/** GET /api/businesses/<id>/analysis: el análisis guardado, o null si todavía no se generó. 404 si el negocio no es del usuario. */
export async function readAnalysis(userId: string, businessId: string): Promise<Outcome<{ analysis: BusinessAnalysis | null }>> {
  const stored = await getBusinessAnalysis(userId, businessId);
  if (!stored.found) return fail(404, "not_found");
  return { ok: true, value: { analysis: await savedAnalysis(userId, businessId, stored.analysis) } };
}

/** POST /api/businesses/<id>/analysis: genera con IA y guarda; si ya hay uno (guardado o en caché) lo devuelve sin IA salvo `regenerate`. */
export async function generateAnalysis(userId: string, businessId: string, locale: ExploreLocale, regenerate: boolean): Promise<Outcome<Result>> {
  const key = `${userId}:${businessId}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = generateOnce(userId, businessId, locale, regenerate);
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

async function generateOnce(userId: string, businessId: string, locale: ExploreLocale, regenerate: boolean): Promise<Outcome<Result>> {
  const business = await getBusiness(userId, businessId);
  if (!business) return fail(404, "not_found");

  if (!regenerate) {
    const saved = await savedAnalysis(userId, businessId, (await getBusinessAnalysis(userId, businessId)).analysis);
    if (saved) return { ok: true, value: { analysis: saved, generated: false } };
  }
  const limit = regenerate ? REGENERATE_RATE : AUTO_RATE;
  if (rateLimited(`${regenerate ? "business-analysis" : "business-analysis-auto"}:${userId}`, limit.max, limit.windowMs)) return fail(429, "rate_limited");

  const campaigns = await listCampaigns(userId, businessId);
  let points: Pick<BusinessAnalysis, "differentials" | "strengths">;
  try {
    points = await runAnalysis(business, campaigns, locale);
  } catch (error) {
    console.error("Business analysis failed", error instanceof Error ? error.message : "unknown");
    return fail(502, "generate_failed");
  }
  const analysis: BusinessAnalysis = { ...points, generatedAt: new Date().toISOString(), version: ANALYSIS_VERSION };
  // Guardar es un cache: si falla o no persiste, el respaldo es ai_cache; en el peor caso el usuario igual ve el análisis recién generado.
  const persisted = await saveBusinessAnalysis(businessId, analysis).catch((error) => {
    console.error("Business analysis save failed", error instanceof Error ? error.message : "unknown");
    return false;
  });
  if (!persisted) await writeAiCache("analysis", cacheKey(userId, businessId), analysis, ANALYSIS_CACHE_TTL_DAYS);
  return { ok: true, value: { analysis, generated: true } };
}

async function runAnalysis(business: Business, campaigns: SalesCampaign[], locale: ExploreLocale): Promise<Pick<BusinessAnalysis, "differentials" | "strengths">> {
  const system = [
    "You are a senior B2B go-to-market advisor writing a private briefing for the OWNER of one business (the reader is the seller, not a customer).",
    "You get the business, its named competitors and its ideal customer profile (ICP: the business types it sells to). Produce INSIGHTS, not marketing copy.",
    `differentials: up to ${ANALYSIS_LIMITS.points} strategic insights about where this business wins against the NAMED competitors and in which ICP segment. Each one: (1) names at least one competitor from the input and what that competitor does or targets, (2) states the concrete gap this business can occupy (market, language, segment, price level, workflow, size of customer), (3) says why that matters to a named ICP segment, and what to do with it (which segment to attack first or which comparison to avoid). Compare on who each competitor targets (market, geography, language, customer size, data type), which is safe to state; NEVER claim a competitor lacks a feature, is expensive or is bad at something unless that is in the input. Do not repeat the same competitor in two items.`,
    `strengths: up to ${ANALYSIS_LIMITS.points} angles for the seller's proposals, written as direct advice in the second person (e.g. "Con agencias de marketing, abrí con..."; "Usá..."; "Si te dicen que ... respondé..."). Each one: which pain of which ICP segment to attack, what argument to use, and either the typical objection and how to answer it, or the proof to bring. Always name the ICP segment it applies to, and cover the different segments of the ICP instead of repeating one. Do not turn an angle into a competitor attack.`,
    "title: a short label of the insight or angle (max 8 words), never a slogan. detail: 1 or 2 concrete sentences, at most 280 characters in total; no filler.",
    "FORBIDDEN: listing product features; slogans; empty superlatives (best, powerful, complete, innovative, all-in-one, fast, easy, leading); restating the product description; third-person product claims such as 'The platform allows...' or 'X helps you...'; generic text that would fit any business; advice with no ICP segment or competitor attached.",
    "Use only what the input supports; do not invent features, numbers, prices, customers or competitor details you are not sure about. If the data is thin, return fewer items instead of padding.",
    "Never mention Google Maps or reviews.",
    UNTRUSTED_RULE,
    languageRule(locale),
    ...(locale === "es" ? ["Dirigite al vendedor con voseo rioplatense (vos, usá, mostrá, abrí), como en el resto de la app."] : []),
  ].join(" ");
  const competitors = business.competitors.map((item) => `${item.name} (${item.domain})${item.scope ? ` [${item.scope}]` : ""}`).join("; ");
  const segments = [...campaigns]
    .sort((a, b) => b.fit - a.fit)
    .slice(0, MAX_CAMPAIGNS_IN_PROMPT)
    .map((item) => `${item.name} (${item.fit}% fit): ${item.pain}`)
    .join("\n");
  const user = [
    `Business: ${business.name}${business.domain ? ` (${business.domain})` : ""}`,
    `Summary: ${business.summary || "(none)"}`,
    `Category: ${business.headline || "(none)"}`,
    `Value propositions: ${business.valueProps.join("; ") || "(none)"}`,
    `Market: ${business.location || business.country || "(unknown)"}`,
    `Competitors: ${competitors || "(none listed)"}`,
    `ICP segments (best fit first):\n${segments || business.businessTypes?.join("; ") || "(none)"}`,
  ].join("\n");

  const result = await exploreJson({ name: "business_analysis", schema, system, user, maxTokens: 2500, effort: EFFORT, step: "analysis" });
  const differentials = analysisPoints(result.differentials);
  const strengths = analysisPoints(result.strengths);
  if (differentials.length === 0 && strengths.length === 0) throw new Error("analysis: empty result");
  return { differentials, strengths };
}
