export type MetaPixelEvent = "PageView" | "CompleteRegistration" | "InitiateCheckout" | "Subscribe" | "Purchase" | "Lead";

type Fbq = (command: "track", event: MetaPixelEvent, params?: Record<string, unknown>) => void;

declare global {
  interface Window {
    fbq?: Fbq;
  }
}

/** Sends a standard Meta Pixel event. Does nothing when the pixel is not loaded yet (SSR, blocked by an ad blocker, tests). */
export function trackMetaEvent(name: MetaPixelEvent, params?: Record<string, unknown>) {
  if (typeof window === "undefined" || typeof window.fbq !== "function") return;
  try {
    if (params) window.fbq("track", name, params);
    else window.fbq("track", name);
  } catch {
    // Tracking must never break the app.
  }
}
