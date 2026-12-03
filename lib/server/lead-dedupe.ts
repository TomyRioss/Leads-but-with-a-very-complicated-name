// Pure helpers: a business search never delivers (or charges) a place the user already has in an earlier batch.
// No runtime imports besides pure helpers, so lead-dedupe.selfcheck.mjs runs them with plain node.
import { placeKeyFromMapsUrl } from "@/lib/server/lead-analysis-input";

/** Places checked per PocketBase query: keeps the filter (and the URL) short. */
export const OWNED_LOOKUP_CHUNK = 25;
/** Queries in flight per lookup. */
export const OWNED_LOOKUP_CONCURRENCY = 4;
/** Max places asked to the provider in the extra pass that replaces repeats (it bills per place returned). */
export const REFILL_MAX_PLACES = 200;

/** How a candidate place is found among the user's saved leads: substrings of maps_url, else the exact URL. */
export type OwnedProbe = { key: string; tokens: string[]; url: string };

/** Stable identity of a place (provider place id, cid or feature id from the URL), else its URL. "" = cannot dedupe. */
export function placeIdentity(mapsUrl: string, placeId = ""): string {
  const id = placeId.trim();
  if (/^[\w-]{10,}$/.test(id)) return `pid:${id}`;
  return placeKeyFromMapsUrl(mapsUrl) || (mapsUrl.trim() ? `url:${mapsUrl.trim()}` : "");
}

export function ownedProbe(mapsUrl: string, placeId = ""): OwnedProbe | null {
  const key = placeIdentity(mapsUrl, placeId);
  if (!key) return null;
  const tokens = new Set<string>();
  const id = placeId.trim();
  if (/^[\w-]{10,}$/.test(id)) tokens.add(id);
  const fromUrl = placeKeyFromMapsUrl(mapsUrl);
  if (fromUrl.startsWith("pid:")) tokens.add(fromUrl.slice(4));
  else if (fromUrl.startsWith("cid:")) tokens.add(`cid=${fromUrl.slice(4)}`);
  else if (fromUrl.startsWith("fid:")) {
    // Saved URLs may keep the feature id raw or percent-encoded.
    tokens.add(fromUrl.slice(4));
    tokens.add(fromUrl.slice(4).replace(":", "%3a"));
  }
  return { key, tokens: [...tokens], url: mapsUrl.trim() };
}

const quote = (value: string) => JSON.stringify(value);

/** Fields asked in the owned lookup: the saved URL plus the business of its batch (absent until migration 1796300000 is applied). */
export const OWNED_LOOKUP_FIELDS = "maps_url,batch,expand.batch.business";

/** A saved lead found by the owned lookup. `business` is undefined when the batch carries no business information. */
export type OwnedSaved = { url: string; business?: string };

/** Where a candidate place already lives in the account: this business (skip it) or another one (add it free of charge). */
export type OwnedMatch = { kind: "same" } | { kind: "other"; businessId: string };

/** Saved lead row of the owned lookup, as returned with OWNED_LOOKUP_FIELDS. */
export type OwnedRow = { maps_url?: string; expand?: { batch?: { business?: unknown } } };

export function ownedSavedFromRow(row: OwnedRow): OwnedSaved {
  const business = row.expand?.batch?.business;
  return { url: row.maps_url ?? "", business: typeof business === "string" ? business : undefined };
}

/**
 * Keys of the probes already saved in the account, split by business. A place saved in the current business always wins ("same").
 * "other" only when the saved batch has a business and it differs from a non-empty current one; anything without business
 * information (unmigrated data, no-business bucket) counts as "same", i.e. the place is skipped as before.
 */
export function classifyOwned(probes: OwnedProbe[], saved: OwnedSaved[], currentBusinessId: string): Map<string, OwnedMatch> {
  const result = new Map<string, OwnedMatch>();
  const withUrl = saved.filter((item) => item.url.trim());
  for (const probe of probes) {
    for (const item of withUrl) {
      if (matchOwned([probe], [item.url]).size === 0) continue;
      const elsewhere = Boolean(currentBusinessId) && Boolean(item.business) && item.business !== currentBusinessId;
      if (!elsewhere) {
        result.set(probe.key, { kind: "same" });
        break;
      }
      if (!result.has(probe.key)) result.set(probe.key, { kind: "other", businessId: item.business as string });
    }
  }
  return result;
}

/** PocketBase filter: the user's saved leads whose maps_url matches any probe. */
/** `onlyCreatedBy`: un vendedor solo se compara con los leads de sus propios lotes (nada de lo que el resto del equipo tiene). */
export function ownedLeadsFilter(userId: string, probes: OwnedProbe[], onlyCreatedBy?: string): string {
  const terms = probes.flatMap((probe) => probe.tokens.length
    ? probe.tokens.map((token) => `maps_url ~ ${quote(token)}`)
    : [`maps_url = ${quote(probe.url)}`]);
  return `batch.user = ${quote(userId)}${onlyCreatedBy ? ` && batch.created_by = ${quote(onlyCreatedBy)}` : ""} && (${terms.join(" || ")})`;
}

/** Keys of the probes that match one of the saved URLs (case-insensitive like PocketBase's `~`). */
export function matchOwned(probes: OwnedProbe[], savedUrls: string[]): Set<string> {
  const saved = savedUrls.map((url) => url.trim()).filter(Boolean);
  const lower = saved.map((url) => url.toLowerCase());
  const owned = new Set<string>();
  for (const probe of probes) {
    const hit = probe.tokens.length
      ? probe.tokens.some((token) => lower.some((url) => url.includes(token.toLowerCase())))
      : saved.includes(probe.url);
    if (hit) owned.add(probe.key);
  }
  return owned;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

/**
 * Places to ask in the extra pass of one keyword when the search came short. The provider returns the first `limit`
 * places, so replacing repeats means asking past what was already asked (`asked + 2 × remaining`). Filters keep
 * their own rule (4× remaining, max 100). Capped at REFILL_MAX_PLACES. 0 = no extra pass.
 */
export function retryPlaceLimit(input: { asked: number; remaining: number; filtered: boolean; skippedOwned: number }): number {
  if (input.remaining <= 0) return 0;
  const forFilters = input.filtered ? Math.min(100, Math.max(input.remaining * 4, 10)) : 0;
  const forRepeats = input.skippedOwned > 0 ? input.asked + input.remaining * 2 : 0;
  return Math.min(REFILL_MAX_PLACES, Math.max(forFilters, forRepeats));
}

