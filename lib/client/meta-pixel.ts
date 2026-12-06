export type MetaPixelEvent = "PageView" | "CompleteRegistration" | "InitiateCheckout" | "Subscribe" | "Purchase" | "Lead";

type Fbq = (command: "track", event: MetaPixelEvent, params?: Record<string, unknown>, options?: { eventID: string }) => void;

declare global {
  interface Window {
    fbq?: Fbq;
  }
}

/** Sends a standard Meta Pixel event. Does nothing when the pixel is not loaded yet (SSR, blocked by an ad blocker, tests). `eventId` is sent as eventID so a future Conversions API event can be deduplicated. */
export function trackMetaEvent(name: MetaPixelEvent, params?: Record<string, unknown>, eventId?: string) {
  if (typeof window === "undefined" || typeof window.fbq !== "function") return;
  try {
    if (eventId) window.fbq("track", name, params ?? {}, { eventID: eventId });
    else if (params) window.fbq("track", name, params);
    else window.fbq("track", name);
  } catch {
    // Tracking must never break the app.
  }
}
