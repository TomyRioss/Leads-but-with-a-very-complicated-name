import "server-only";
import { createHash } from "node:crypto";
import { decodeIconDataUrl, faviconLinks, MAX_ICON_BYTES, sniffImage, type IconType } from "@/lib/mcp-icon";
import { normalizeCustomMcpUrl, safeMcpFetch } from "@/lib/server/mcp/custom-transport";

// Logo of a connection, resolved on the server: the browser never contacts the MCP host (privacy, CSP, SSRF).
// Order: custom logo (data URL or https URL) > favicon of the server host > none (the UI falls back to an icon).
const FETCH_TIMEOUT_MS = 4_000;
const HTML_BYTES = 128 * 1024;
const HIT_TTL_MS = 6 * 60 * 60_000;
const MISS_TTL_MS = 15 * 60_000;
const MAX_ENTRIES = 200;

export type ConnectionIcon = { bytes: Uint8Array; type: IconType };
type Entry = { expiresAt: number; value: ConnectionIcon | null };
const cache = new Map<string, Entry>();
const flights = new Map<string, Promise<ConnectionIcon | null>>();

/** Reads at most `limit` bytes. Past the limit it gives up (null), or keeps the first `limit` bytes with `truncate` (HTML heads). */
async function readBounded(response: Response, limit: number, truncate = false): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get("content-length"));
  if (!truncate && Number.isFinite(declared) && declared > limit) { await response.body?.cancel().catch(() => undefined); return null; }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        if (!truncate) return null;
        chunks.push(value.subarray(0, value.byteLength - (total - limit)));
        total = limit;
        break;
      }
      chunks.push(value);
    }
  } catch { return null; }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

/** GET through the SSRF-safe fetch (public HTTPS only, pinned DNS, validated redirects). Never throws. */
async function get(url: string, accept: string, limit: number, truncate = false): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  try {
    const response = await safeMcpFetch(normalizeCustomMcpUrl(url), { method: "GET", headers: { Accept: accept }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (response.status !== 200) { await response.body?.cancel().catch(() => undefined); return null; }
    const bytes = await readBounded(response, limit, truncate);
    return bytes ? { bytes, contentType: response.headers.get("content-type") ?? "" } : null;
  } catch { return null; }
}

async function fetchImage(url: string): Promise<ConnectionIcon | null> {
  const result = await get(url, "image/png,image/x-icon,image/*;q=0.8", MAX_ICON_BYTES);
  const type = result ? sniffImage(result.bytes) : null;
  return result && type ? { bytes: result.bytes, type } : null;
}

async function discoverFavicon(serverUrl: string): Promise<ConnectionIcon | null> {
  let origin: URL;
  try { origin = new URL(normalizeCustomMcpUrl(serverUrl)); } catch { return null; }
  const root = `${origin.origin}/`;
  const html = await get(root, "text/html", HTML_BYTES, true);
  const declared = html && /html/i.test(html.contentType) ? faviconLinks(new TextDecoder().decode(html.bytes), root) : [];
  for (const candidate of [...declared, `${origin.origin}/favicon.ico`]) {
    const image = await fetchImage(candidate);
    if (image) return image;
  }
  return null;
}

async function resolve(row: { url: string; icon?: string }): Promise<ConnectionIcon | null> {
  const custom = row.icon?.trim();
  if (custom?.startsWith("data:")) return decodeIconDataUrl(custom);
  if (custom) return (await fetchImage(custom)) ?? discoverFavicon(row.url);
  return discoverFavicon(row.url);
}

/** Logo of a connection (cached per instance; misses are remembered for a short time). */
export function resolveCustomMcpIcon(row: { url: string; icon?: string }): Promise<ConnectionIcon | null> {
  let origin = "";
  try { origin = new URL(row.url).origin; } catch { return Promise.resolve(null); }
  const key = createHash("sha256").update(origin).update("\0").update(row.icon ?? "").digest("hex");
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.value);
  const flying = flights.get(key);
  if (flying) return flying;
  const flight = resolve(row).catch(() => null).then((value) => {
    cache.delete(key);
    cache.set(key, { expiresAt: Date.now() + (value ? HIT_TTL_MS : MISS_TTL_MS), value });
    if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    return value;
  }).finally(() => flights.delete(key));
  flights.set(key, flight);
  return flight;
}
