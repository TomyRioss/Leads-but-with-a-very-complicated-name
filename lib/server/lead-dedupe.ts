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

/** PocketBase filter: the user's saved leads whose maps_url matches any probe. */
export function ownedLeadsFilter(userId: string, probes: OwnedProbe[]): string {
  const terms = probes.flatMap((probe) => probe.tokens.length
    ? probe.tokens.map((token) => `maps_url ~ ${quote(token)}`)
    : [`maps_url = ${quote(probe.url)}`]);
  return `batch.user = ${quote(userId)} && (${terms.join(" || ")})`;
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

