"use client";

import { useEffect, useState } from "react";
import { INTEGRATION_FLASH_COOKIE, parseIntegrationFlash, type IntegrationFlash } from "@/lib/integration-flash";
import { trackChannelConnected } from "@/lib/client/meta-pixel-session";

// Legacy result params (?google=...) from before the flash cookie; stripped silently.
const LEGACY_PARAMS = ["google"];

/** Reads the integration flash once and deletes it immediately; also cleans legacy params from the URL. */
export function takeIntegrationFlash(): IntegrationFlash | null {
  const url = new URL(window.location.href);
  if (LEGACY_PARAMS.some((name) => url.searchParams.has(name))) {
    LEGACY_PARAMS.forEach((name) => url.searchParams.delete(name));
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }
  const raw = document.cookie.split("; ").find((item) => item.startsWith(`${INTEGRATION_FLASH_COOKIE}=`))?.slice(INTEGRATION_FLASH_COOKIE.length + 1);
  if (raw === undefined) return null;
  document.cookie = `${INTEGRATION_FLASH_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
  return parseIntegrationFlash(decodeURIComponent(raw));
}

/** Milliseconds the result notice stays visible before it dismisses itself. */
export const INTEGRATION_FLASH_VISIBLE_MS = 4000;

/** The OAuth callback saved a Google connection: ConnectChannel (gmail) only when Gmail is among the granted permissions (a Drive-only connect is not a channel). */
async function trackGmailIfGranted() {
  const status = await fetch("/api/integrations/google/status", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null), () => null) as { connected?: boolean; features?: { gmail?: boolean } } | null;
  if (status?.connected && status.features?.gmail) await trackChannelConnected("gmail");
}

/** Flash for `provider` taken on mount (null until then / when there is none). Reloading never shows it again; it dismisses itself after ~4 s. */
export function useIntegrationFlash(provider: string): IntegrationFlash | null {
  const [flash, setFlash] = useState<IntegrationFlash | null>(null);
  useEffect(() => {
    const taken = takeIntegrationFlash();
    if (taken?.provider === "google" && taken.status === "connected") void trackGmailIfGranted();
    // ponytail: a flash for another provider is consumed and dropped; route by provider when a 2nd one ships.
    // Deferred: the cookie is an external store read once on mount (avoids a sync setState in the effect body).
    if (taken?.provider === provider) queueMicrotask(() => setFlash(taken));
  }, [provider]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), INTEGRATION_FLASH_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  return flash;
}
