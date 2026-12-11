import "server-only";
import type { CompetitorScope, ExploreCompetitor, ExploreCompetitors, ExploreProduct } from "@/lib/explore/types";
import { readAiCache, writeAiCache } from "@/lib/server/ai-cache";
import { exploreJson, hostOf, languageRule, objectSchema, str, strList, UNTRUSTED_RULE, webSearchTool, type ExploreLive, type ExploreLocale, type ReasoningEffort } from "@/lib/server/explore/ai";
import { competitorsCacheKey, EXPLORE_CACHE_TTL_DAYS } from "@/lib/server/explore/dedupe";

const EFFORT: ReasoningEffort = "low";
const MAX_COMPETITORS = 16;
const MIN_COMPETITORS = 10; // asked for in the prompt; fewer is shown as is (never invented to fill)
// ponytail: one bounded retry only when the answer is clearly poor (< 6, usually a failed search); 6-9 is shown as is.
const RETRY_BELOW = 6;
// Fewer locals than this also triggers the one retry; a result with none is never cached.
const RETRY_BELOW_LOCAL = 2;
const MIN_LOCAL = 4; // asked for in the prompt
// Two passes (web research, then the streamed JSON with 10-16 competitors, each with summary + differentiators) take 60-130 s.
// Prod/dev 2026-12-11: the old 120 s limit cut healthy runs at 122 s ("step_failed") with no retry.
// exploreJson retries a transient failure (hung provider, 5xx, unparsable output) once inside TOTAL_MS; the poor-answer retry
// below only starts early enough to finish inside the route's maxDuration (300 s).
const ATTEMPT_MS = 170_000;
const TOTAL_MS = 250_000;
const STEP_BUDGET_MS = 280_000;
const QUALITY_RETRY_MAX_ELAPSED_MS = 110_000;
const SCOPES: readonly CompetitorScope[] = ["local", "international"];
const SUMMARY_MAX = 240; // what the competitor does: 1-2 short sentences
const ITEM_DIFFERENTIATORS_MAX = 3; // product vs that competitor

/** Bumped when the cached shape changes: v6 = per-competitor summary + differentiators; v5 = adds differentiators; v2 = competitors tagged local / international; v3 = 10-16 instead of 8; v4 = at least one local (v3 cached some all-international results). */
export const COMPETITORS_CACHE_VERSION = "v6";
export const competitorsKey = (product: Parameters<typeof competitorsCacheKey>[0], locale: string) =>
  `${COMPETITORS_CACHE_VERSION}:${competitorsCacheKey(product, locale)}`;

/** Dev-only "regenerate": skips the cache read. Ignored outside `next dev`. */
export function canRegenerate(requested: unknown): boolean {
  return requested === true && process.env.NODE_ENV === "development";
}

const schema = objectSchema({
  headline: { type: "string", maxLength: 80 },
  valueProps: { type: "array", maxItems: 3, items: { type: "string", maxLength: 120 } },
  buyerSearches: { type: "array", maxItems: 3, items: { type: "string", maxLength: 100 } },
  differentiators: { type: "array", maxItems: 5, items: { type: "string", maxLength: 140 } },
  competitors: {
    type: "array",
    maxItems: MAX_COMPETITORS,
    items: objectSchema({
      name: { type: "string", maxLength: 80 },
      domain: { type: "string", maxLength: 120 },
      scope: { type: "string", enum: [...SCOPES] },
      summary: { type: "string", maxLength: SUMMARY_MAX },
      differentiators: { type: "array", maxItems: ITEM_DIFFERENTIATORS_MAX, items: { type: "string", maxLength: 140 } },
    }),
  },
});

/** "linktr.ee" → "Linktr". */
const nameOf = (domain: string) => (domain ? domain.split(".")[0].replace(/^./, (char) => char.toUpperCase()) : "");
const isScope = (value: unknown): value is CompetitorScope => value === "local" || value === "international";
/** Locals first, then internationals, then untagged; stable inside each group. */
const scopeRank = (item: ExploreCompetitor) => (item.scope === "local" ? 0 : item.scope === "international" ? 1 : 2);

const localCount = (value: Pick<ExploreCompetitors, "competitors">) => value.competitors.filter((item) => item.scope === "local").length;

const isCompetitors = (value: unknown): value is ExploreCompetitors => {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : null;
  return Boolean(record && typeof record.headline === "string" && record.headline && Array.isArray(record.valueProps)
    && Array.isArray(record.buyerSearches) && Array.isArray(record.competitors) && record.competitors.length > 0
    // Never served without a local competitor (pre-v2 shape or all-international); a result with some untagged item is (avoids paying again per visit).
    && record.competitors.some((item) => item && typeof item === "object" && (item as { scope?: unknown }).scope === "local"));
};

/**
 * Step 2: positioning and real competitors found with web_search, split into local (product's market) and international.
 * Cached across users for EXPLORE_CACHE_TTL_DAYS (same product domain or name+summary, market and locale): a hit skips the model.
 * `options.regenerate` skips the cache read in development only (the fresh result still overwrites the cache).
 */
export async function runCompetitors(product: ExploreProduct, locale: ExploreLocale, live?: ExploreLive, options?: { regenerate?: boolean }): Promise<ExploreCompetitors> {
  const cacheKey = competitorsKey(product, locale);
  if (!canRegenerate(options?.regenerate)) {
    const cached = await readAiCache<ExploreCompetitors>("competitors", cacheKey);
    if (isCompetitors(cached)) {
      live?.text(JSON.stringify(cached)); // One chunk so the card renders like a live answer.
      return cached;
    }
  }
  const market = product.location || product.country;
  const marketRule = market
    ? `The product's local market is ${market}.`
    : "The product's local market is unknown: infer the country from the website domain (country-code TLD such as .ar, .es, .mx) and from the language of the name and summary.";
  const system = [
    "You map the market of a product for a sales tool.",
    marketRule,
    "Call web_search to find real competitors that sell a similar product to the same kind of customer: run at least one search scoped to the local market (country name or local language) and at least one global search.",
    "headline: a short category label for the product (2-6 words, e.g. \"No-code small business pages\").",
    "valueProps: exactly 3 short value propositions of the product.",
    "buyerSearches: exactly 3 typical searches a buyer types when looking for this kind of product.",
    `competitors: two groups, at least ${MIN_COMPETITORS} and at most ${MAX_COMPETITORS} companies in total (ideally ${MIN_COMPETITORS}-${MAX_COMPETITORS}), each with its official, verifiable website domain (as seen in the search results) and a scope.`,
    `Split them in two groups: ${MIN_LOCAL} to 8 local competitors (scope \"local\"): companies based in or mainly selling to the same country/market as the product (inferred from the domain and language if the market is unknown);`,
    `and ${MIN_LOCAL} to 8 international competitors (scope \"international\"): companies from other countries or global players.`,
    `At least ${MIN_LOCAL} competitors must have scope \"local\"; never return only international ones. Search again for local players (local language, local directories) before settling for fewer.`,
    "Only real companies you found in search results, with the domain you saw there; never invent a company or a domain; never the product itself; no marketplaces or review sites.",
    `For each competitor also give summary (1-2 short sentences on what that company does, from what you saw on its site) and differentiators (2 to ${ITEM_DIFFERENTIATORS_MAX} short sentences on how the given product differs from THAT competitor: what the product does that the competitor does not, or does better, or a different target customer; based only on the product summary and what you saw on the competitor's site; no generic claims; an empty list when you cannot tell).`,
    "differentiators: 3 to 5 concrete differences between the product and those competitors (what the product does that they do not, or does better), one short sentence each, based on the product summary and on what you saw in the competitors' sites; no generic claims such as \"better quality\" or \"best price\".",
    UNTRUSTED_RULE,
    languageRule(locale),
  ].join(" ");
  const user = `Product: ${product.name}\nWebsite: ${product.domain || "(none)"}\nSummary: ${product.summary}\nMarket: ${market || "(unknown: infer it from the website domain and the language)"}`;
  // research: web_search only runs without a strict json_schema (see exploreJson). maxTokens: 16 items ≈ +300 output tokens over 8; exploreJson keeps an 8000 floor anyway (thinking tokens).
  const ask = async (attemptMs: number, totalMs: number, attempts: number): Promise<ExploreCompetitors> => {
    const result = await exploreJson({ name: "explore_competitors", schema, system, user, tools: [webSearchTool(4)], maxToolCalls: 5, maxTokens: 2500, timeoutMs: attemptMs, totalMs, attempts, research: true, live, effort: EFFORT, step: "competitors" });
    const seen = new Set(product.domain ? [product.domain] : []);
    const competitors = (Array.isArray(result.competitors) ? result.competitors : []).flatMap((item): ExploreCompetitor[] => {
      // With web_search on, the model sometimes returns bare domains ("wix.com") instead of {name, domain, scope}.
      const record = typeof item === "string" ? { domain: item } : item && typeof item === "object" ? item as Record<string, unknown> : null;
      if (!record) return [];
      const domain = hostOf(record.domain);
      const name = str(record.name, 80) || nameOf(domain);
      if (!name || !domain || seen.has(domain)) return [];
      seen.add(domain);
      const summary = str(record.summary, SUMMARY_MAX);
      const differentiators = strList(record.differentiators, ITEM_DIFFERENTIATORS_MAX, 140);
      return [{ name, domain, ...(isScope(record.scope) ? { scope: record.scope } : {}), ...(summary ? { summary } : {}), ...(differentiators.length ? { differentiators } : {}) }];
    }).sort((a, b) => scopeRank(a) - scopeRank(b)).slice(0, MAX_COMPETITORS); // Array sort is stable.
    return {
      headline: str(result.headline, 80),
      valueProps: strList(result.valueProps, 3, 120),
      buyerSearches: strList(result.buyerSearches, 3, 100),
      differentiators: strList(result.differentiators, 5, 140),
      competitors,
    };
  };
  const startedAt = Date.now();
  let value = await ask(ATTEMPT_MS, TOTAL_MS, 2);
  if (Date.now() - startedAt < QUALITY_RETRY_MAX_ELAPSED_MS && (!value.headline || value.competitors.length < RETRY_BELOW || localCount(value) < RETRY_BELOW_LOCAL)) {
    live?.reset();
    const second = await ask(Math.min(ATTEMPT_MS, STEP_BUDGET_MS - (Date.now() - startedAt)), STEP_BUDGET_MS - (Date.now() - startedAt), 1).catch(() => null); // The first answer still counts if the retry fails.
    // Better = more locals (up to the minimum), then more competitors.
    const rank = (v: ExploreCompetitors) => Math.min(localCount(v), RETRY_BELOW_LOCAL) * 100 + v.competitors.length;
    if (second?.headline && (!value.headline || rank(second) > rank(value))) value = second;
  }
  if (!value.headline || value.competitors.length === 0) throw new Error("competitors: empty result");
  if (localCount(value) > 0) await writeAiCache("competitors", cacheKey, value, EXPLORE_CACHE_TTL_DAYS); // Never cache a result with no local.
  return value;
}
