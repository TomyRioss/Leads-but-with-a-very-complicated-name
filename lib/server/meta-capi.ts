import { createHash } from "node:crypto";
// Relative path with extension: the node selfcheck cannot resolve the "@/" alias.
// @ts-expect-error TS5097: ".ts" import path (needed by node --experimental-strip-types)
import { META_PIXEL_ID } from "../meta-pixel.ts";

// Meta Conversions API (server events). Today only Purchase for Mercado Pago subscription charges, deduplicated with the browser
// event by event_id. Off unless META_CAPI_ENABLED=1 and META_CAPI_ACCESS_TOKEN is set (production only).

/** Graph API version (stable since 2026-11-04; v25.0 is supported until 2028-07). */
export const META_GRAPH_VERSION = "v27.0";
const TIMEOUT_MS = 5_000;
const FIELD_MAX = 512;

export type MetaRequestContext = { fbp: string; fbc: string; ip: string; ua: string };

export type MetaPurchase = {
  eventId: string;
  value: number;
  currency: string;
  planId: string;
  planName: string;
  email?: string;
  phone?: string;
  fbp?: string;
  fbc?: string;
  ip?: string;
  ua?: string;
  eventSourceUrl: string;
  /** Unix seconds. */
  eventTime: number;
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
// Control characters are removed so a crafted cookie or header cannot break the stored value.
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, FIELD_MAX);

export const isMetaCapiEnabled = () => process.env.META_CAPI_ENABLED === "1" && Boolean(process.env.META_CAPI_ACCESS_TOKEN?.trim());

/** Cookies _fbp/_fbc, client IP and user agent of a checkout request (stored on the subscription row to attribute later charges). */
export function metaContextFromRequest(request: Request): MetaRequestContext {
  const cookies = new Map<string, string>();
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0) cookies.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0];
  return {
    fbp: clean(cookies.get("_fbp")),
    fbc: clean(cookies.get("_fbc")),
    ip: clean(forwarded || request.headers.get("x-real-ip")),
    ua: clean(request.headers.get("user-agent")),
  };
}

/** The body Meta expects for one Purchase. Email and phone are normalized and hashed (SHA-256); the rest is sent as is. */
export function buildPurchasePayload(event: MetaPurchase, testEventCode?: string) {
  const email = event.email?.trim().toLowerCase();
  const phone = event.phone?.replace(/\D/g, "");
  const userData: Record<string, unknown> = {
    ...(email ? { em: [sha256(email)] } : {}),
    ...(phone ? { ph: [sha256(phone)] } : {}),
    ...(event.ip ? { client_ip_address: event.ip } : {}),
    ...(event.ua ? { client_user_agent: event.ua } : {}),
    ...(event.fbp ? { fbp: event.fbp } : {}),
    ...(event.fbc ? { fbc: event.fbc } : {}),
  };
  return {
    data: [{
      event_name: "Purchase",
      event_time: event.eventTime,
      event_id: event.eventId,
      action_source: "website",
      event_source_url: event.eventSourceUrl,
      user_data: userData,
      custom_data: { value: event.value, currency: event.currency, content_name: event.planName, content_ids: [event.planId], content_type: "product", num_items: 1 },
    }],
    ...(testEventCode ? { test_event_code: testEventCode } : {}),
  };
}

/** Which user_data keys a Purchase carries, as booleans only (never the values or their hashes). */
export function metaUserDataPresence(event: Pick<MetaPurchase, "email" | "phone" | "fbp" | "fbc" | "ip" | "ua">) {
  return {
    em: Boolean(event.email?.trim()),
    ph: Boolean(event.phone?.replace(/\D/g, "")),
    fbp: Boolean(event.fbp),
    fbc: Boolean(event.fbc),
    ip: Boolean(event.ip),
    ua: Boolean(event.ua),
  };
}

const LOG_PREFIX = "[meta-capi]";
const LOG_MAX = 1_000;
const truncate = (value: string, max = LOG_MAX) => (value.length > max ? `${value.slice(0, max)}...` : value);

/** One structured JSON line per step ("[meta-capi] {...}") so the whole Purchase flow can be followed in Vercel logs. Fields must never hold secrets or personal data. */
export function logMeta(level: "info" | "error", step: string, fields: Record<string, unknown> = {}) {
  console[level](`${LOG_PREFIX} ${JSON.stringify({ step, ...fields })}`);
}

/** Sends one Purchase to the Conversions API. Never throws: failures are logged. Returns whether Meta accepted it. */
export async function sendMetaPurchase(event: MetaPurchase): Promise<boolean> {
  const tokenSet = Boolean(process.env.META_CAPI_ACCESS_TOKEN?.trim());
  const flagSet = process.env.META_CAPI_ENABLED === "1";
  if (!flagSet || !tokenSet) {
    logMeta("info", "send_skipped", { reason: "disabled", flagSet, tokenSet, eventId: event.eventId });
    return false;
  }
  const pixelId = process.env.META_PIXEL_ID?.trim() || META_PIXEL_ID;
  const token = process.env.META_CAPI_ACCESS_TOKEN!.trim();
  const testEventCode = process.env.META_TEST_EVENT_CODE?.trim() || undefined;
  // Any text that could echo the token (network errors, Meta messages) is scrubbed before it reaches the logs.
  const scrub = (text: string) => truncate(text.split(token).join("[redacted]").split(encodeURIComponent(token)).join("[redacted]"));
  const startedAt = Date.now();
  const base = { eventId: event.eventId, graphVersion: META_GRAPH_VERSION, pixelId, testEventCode: testEventCode ?? null, hasTestEventCode: Boolean(testEventCode), userData: metaUserDataPresence(event), value: event.value, currency: event.currency };
  logMeta("info", "send_start", base);
  try {
    const response = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/${pixelId}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildPurchasePayload(event, testEventCode)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const durationMs = Date.now() - startedAt;
    const text = await response.text().catch(() => "");
    let json: Record<string, unknown> | null = null;
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON: logged as raw text below */ }
    if (!response.ok) {
      const meta = (json?.error ?? null) as Record<string, unknown> | null;
      const metaError = meta ? { message: meta.message, type: meta.type, code: meta.code, error_subcode: meta.error_subcode, fbtrace_id: meta.fbtrace_id } : null;
      logMeta("error", "send_rejected", { ...base, status: response.status, durationMs, metaError: scrub(metaError ? JSON.stringify(metaError) : text) });
      return false;
    }
    logMeta("info", "send_ok", { ...base, status: response.status, durationMs, events_received: json?.events_received ?? null, messages: json?.messages ?? null, fbtrace_id: json?.fbtrace_id ?? null });
    return true;
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    logMeta("error", "send_failed", { ...base, durationMs: Date.now() - startedAt, timedOut, errorName: error instanceof Error ? error.name : "unknown", error: scrub(error instanceof Error ? error.message : "unknown error") });
    return false;
  }
}
