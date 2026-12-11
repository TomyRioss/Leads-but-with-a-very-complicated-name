import "server-only";
import type { ExploreInput, ExploreProduct } from "@/lib/explore/types";
import { resolveLocation } from "@/lib/server/geography";
import { readAiCache, writeAiCache } from "@/lib/server/ai-cache";
import { exploreJson, hostOf, languageRule, objectSchema, str, UNTRUSTED_RULE, webFetchTool, webSearchTool, type ExploreLive, type ExploreLocale, type ReasoningEffort } from "@/lib/server/explore/ai";
import { EXPLORE_CACHE_TTL_DAYS, researchCacheKey } from "@/lib/server/explore/dedupe";

const EFFORT: ReasoningEffort = "low";

/** Bumped when the cached card changes: v2 = web mode runs the tools for real (v1 cards were written from memory: generic summary, no country). */
export const RESEARCH_CACHE_VERSION = "v2";

const schema = objectSchema({
  name: { type: "string", maxLength: 80 },
  summary: { type: "string", maxLength: 400 },
  location: { type: "string", maxLength: 80 },
  country: { type: "string", maxLength: 60 },
});

function describeInput(input: ExploreInput) {
  if (input.mode === "web") return `Website of the product: ${input.url}`;
  if (input.mode === "text") return `Product description written by the visitor:\n"""${input.description}"""`;
  return `Services answers written by the visitor:\nWhat they offer: """${input.offer}"""\nIdeal customer: """${input.idealCustomer}"""\nMarkets / regions: """${input.markets}"""`;
}

/** Canonical country name for Apify searches, or "" when unknown. */
export async function canonicalCountry(value: string) {
  if (!value) return "";
  try {
    const resolution = await resolveLocation(value, "", "");
    return resolution.ok ? resolution.location.country : "";
  } catch {
    return "";
  }
}

const isProduct = (value: unknown): value is ExploreProduct => {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : null;
  return Boolean(record && typeof record.name === "string" && record.name && typeof record.summary === "string" && record.summary
    && typeof record.domain === "string" && typeof record.location === "string" && typeof record.country === "string");
};

/**
 * Step 1: product card. Web mode reads the site (web_fetch) and searches the web; text/services derive it from the visitor's words.
 * Cached across users for EXPLORE_CACHE_TTL_DAYS (same domain, or same visitor text, and locale): a hit skips the model.
 * `options.regenerate` skips the cache read (the fresh result still overwrites it); the caller gates it to development (canRegenerate).
 */
export async function runResearch(input: ExploreInput, locale: ExploreLocale, live?: ExploreLive, options?: { regenerate?: boolean }): Promise<ExploreProduct> {
  const domain = input.mode === "web" ? hostOf(input.url) : "";
  const web = input.mode === "web" && Boolean(domain);
  const cacheKey = `${RESEARCH_CACHE_VERSION}:${researchCacheKey(input, domain, locale)}`;
  const cached = options?.regenerate ? null : await readAiCache<ExploreProduct>("research", cacheKey);
  if (isProduct(cached)) {
    live?.text(JSON.stringify(cached)); // One chunk so the card renders like a live answer.
    return cached;
  }
  const system = [
    "You profile a product or service so a sales tool can find its customers.",
    web
      ? `First call web_fetch on ${input.mode === "web" ? input.url : ""} to read the site; use web_search at most once only if the site is unreadable. Base every field on what you read; never answer from memory.`
      : "Derive every field only from the visitor's text. Do not invent facts that are not implied by it.",
    "name: the product or company name (short); if none is given, a short descriptive name.",
    "summary: 1-2 sentences: what it is, for whom, and its main benefit.",
    "location: main country or region where it sells, or \"\" only if nothing points to one.",
    "country: the single main country name in English (e.g. \"Argentina\", \"Spain\", \"United States\"). Infer it from the site (address, currency, phone prefix, shipping, language) and from the domain (country-code TLD such as .ar, .es, .mx); \"\" only if nothing points to one.",
    UNTRUSTED_RULE,
    languageRule(locale),
  ].join(" ");
  const result = await exploreJson({
    name: "explore_product",
    schema,
    system,
    user: describeInput(input),
    tools: web ? [webFetchTool(2, [domain]), webSearchTool(1)] : [],
    maxToolCalls: 3,
    maxTokens: 1200,
    timeoutMs: 120_000, totalMs: 240_000, // Per attempt; exploreJson retries a transient failure once inside totalMs.
    research: web, // Tools only run without a strict json_schema (see exploreJson); text/services have no tools.
    live,
    effort: EFFORT,
    step: "research",
  });
  const name = str(result.name, 80);
  const summary = str(result.summary, 400);
  if (!name || !summary) throw new Error("research: empty product");
  const product: ExploreProduct = {
    name,
    domain,
    summary,
    location: str(result.location, 80),
    country: await canonicalCountry(str(result.country, 60)),
  };
  await writeAiCache("research", cacheKey, product, EXPLORE_CACHE_TTL_DAYS);
  return product;
}
