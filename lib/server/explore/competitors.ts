import "server-only";
import type { CompetitorScope, ExploreCompetitor, ExploreCompetitors, ExploreProduct } from "@/lib/explore/types";
import { readAiCache, writeAiCache } from "@/lib/server/ai-cache";
import { exploreJson, hostOf, languageRule, objectSchema, str, strList, UNTRUSTED_RULE, webSearchTool, type ExploreLive, type ExploreLocale, type ReasoningEffort } from "@/lib/server/explore/ai";
import { competitorsCacheKey, EXPLORE_CACHE_TTL_DAYS } from "@/lib/server/explore/dedupe";

const EFFORT: ReasoningEffort = "low";
const MAX_COMPETITORS = 8;
const SCOPES: readonly CompetitorScope[] = ["local", "international"];

/** Bumped when the cached shape changes: v2 = competitors tagged local / international. */
export const COMPETITORS_CACHE_VERSION = "v2";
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
  competitors: {
    type: "array",
    maxItems: MAX_COMPETITORS,
    items: objectSchema({
      name: { type: "string", maxLength: 80 },
      domain: { type: "string", maxLength: 120 },
      scope: { type: "string", enum: [...SCOPES] },
    }),
  },
});

/** "linktr.ee" → "Linktr". */
const nameOf = (domain: string) => (domain ? domain.split(".")[0].replace(/^./, (char) => char.toUpperCase()) : "");
const isScope = (value: unknown): value is CompetitorScope => value === "local" || value === "international";
/** Locals first, then internationals, then untagged; stable inside each group. */
const scopeRank = (item: ExploreCompetitor) => (item.scope === "local" ? 0 : item.scope === "international" ? 1 : 2);

const isCompetitors = (value: unknown): value is ExploreCompetitors => {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : null;
  return Boolean(record && typeof record.headline === "string" && record.headline && Array.isArray(record.valueProps)
    && Array.isArray(record.buyerSearches) && Array.isArray(record.competitors) && record.competitors.length > 0
    // Pre-v2 shape (no scope at all) is never served; a v2 result with some untagged item is (avoids paying again per visit).
    && record.competitors.some((item) => item && typeof item === "object" && isScope((item as { scope?: unknown }).scope)));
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
    "competitors: two groups, 8 companies at most in total, each with its official website domain (e.g. \"wix.com\") and a scope.",
    "4 local competitors (scope \"local\"): companies based in or mainly selling to the same country/market as the product.",
    "4 international competitors (scope \"international\"): companies from other countries or global players.",
    "At least 2 of each group when they exist. Only companies you found in search results; never the product itself; no marketplaces or review sites.",
    UNTRUSTED_RULE,
    languageRule(locale),
  ].join(" ");
  const user = `Product: ${product.name}\nWebsite: ${product.domain || "(none)"}\nSummary: ${product.summary}\nMarket: ${market || "(unknown: infer it from the website domain and the language)"}`;
  const result = await exploreJson({ name: "explore_competitors", schema, system, user, tools: [webSearchTool(3)], maxToolCalls: 4, maxTokens: 1500, live, effort: EFFORT, step: "competitors" });

  const seen = new Set(product.domain ? [product.domain] : []);
  const competitors = (Array.isArray(result.competitors) ? result.competitors : []).flatMap((item): ExploreCompetitor[] => {
    // With web_search on, the model sometimes returns bare domains ("wix.com") instead of {name, domain, scope}.
    const record = typeof item === "string" ? { domain: item } : item && typeof item === "object" ? item as Record<string, unknown> : null;
    if (!record) return [];
    const domain = hostOf(record.domain);
    const name = str(record.name, 80) || nameOf(domain);
    if (!name || !domain || seen.has(domain)) return [];
    seen.add(domain);
    return [isScope(record.scope) ? { name, domain, scope: record.scope } : { name, domain }];
  }).sort((a, b) => scopeRank(a) - scopeRank(b)).slice(0, MAX_COMPETITORS); // Array sort is stable.
  const headline = str(result.headline, 80);
  if (!headline || competitors.length === 0) throw new Error("competitors: empty result");
  const value: ExploreCompetitors = {
    headline,
    valueProps: strList(result.valueProps, 3, 120),
    buyerSearches: strList(result.buyerSearches, 3, 100),
    competitors,
  };
  await writeAiCache("competitors", cacheKey, value, EXPLORE_CACHE_TTL_DAYS);
  return value;
}
