export type MetaPixelEvent = "PageView" | "CompleteRegistration" | "InitiateCheckout" | "Subscribe" | "Purchase" | "Lead" | "Search" | "ViewContent" | "Contact";
/** Custom events (fbq "trackCustom"): Leadta funnel steps that have no standard Meta event. */
export type MetaPixelCustomEvent = "CreateBusiness" | "ConnectChannel" | "FirstOutreach";

type Fbq = (command: "track" | "trackCustom", event: string, params?: Record<string, unknown>, options?: { eventID: string }) => void;

declare global {
  interface Window {
    fbq?: Fbq;
  }
}

/** Calls fbq. false when the pixel is not loaded (SSR, blocked by an ad blocker, tests) or the call threw: nothing was sent. */
function send(command: "track" | "trackCustom", name: string, params?: Record<string, unknown>, eventId?: string): boolean {
  if (typeof window === "undefined" || typeof window.fbq !== "function") return false;
  try {
    if (eventId) window.fbq(command, name, params ?? {}, { eventID: eventId });
    else if (params) window.fbq(command, name, params);
    else window.fbq(command, name);
    return true;
  } catch {
    return false; // Tracking must never break the app.
  }
}

/** Sends a standard Meta Pixel event. Returns whether it was sent. `eventId` is sent as eventID so a future Conversions API event can be deduplicated. */
export function trackMetaEvent(name: MetaPixelEvent, params?: Record<string, unknown>, eventId?: string): boolean {
  return send("track", name, params, eventId);
}

/** Sends a custom Meta Pixel event (trackCustom). Returns whether it was sent. */
export function trackMetaCustomEvent(name: MetaPixelCustomEvent, params?: Record<string, unknown>, eventId?: string): boolean {
  return send("trackCustom", name, params, eventId);
}

/** localStorage key of the "already sent" flag: one per event and user (`suffix` adds the channel of ConnectChannel). */
export function metaOnceKey(name: string, userId: string, suffix?: string) {
  return `leadta_px_${name}_${userId}${suffix ? `_${suffix}` : ""}`;
}

// Covers storage that is blocked or full: the flag still holds for this page view.
const sentInMemory = new Set<string>();

/** Runs `fire` unless this event was already sent for this user. The flag is stored only when `fire` returns true, so a pixel that is not loaded yet can retry later. */
function once(key: string, fire: () => boolean): boolean {
  if (typeof window === "undefined" || sentInMemory.has(key)) return false;
  try {
    if (window.localStorage.getItem(key) !== null) return false;
  } catch { /* storage blocked: the in-memory set is the only flag */ }
  if (!fire()) return false;
  sentInMemory.add(key);
  try { window.localStorage.setItem(key, "1"); } catch { /* ignore */ }
  return true;
}

type OnceOptions = { eventId?: string; suffix?: string };

/** Standard event, once per user (see `metaOnceKey`). Call it only after the backend confirmed the action. Returns whether it was sent. */
export function trackMetaOnce(userId: string, name: MetaPixelEvent, params?: Record<string, unknown>, options: OnceOptions = {}): boolean {
  if (!userId) return false;
  return once(metaOnceKey(name, userId, options.suffix), () => trackMetaEvent(name, params, options.eventId));
}

/** Custom event, once per user (see `metaOnceKey`). Call it only after the backend confirmed the action. Returns whether it was sent. */
export function trackMetaCustomOnce(userId: string, name: MetaPixelCustomEvent, params?: Record<string, unknown>, options: OnceOptions = {}): boolean {
  if (!userId) return false;
  return once(metaOnceKey(name, userId, options.suffix), () => trackMetaCustomEvent(name, params, options.eventId));
}
