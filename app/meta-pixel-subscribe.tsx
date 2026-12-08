"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { trackMetaEvent } from "@/lib/client/meta-pixel";
import { MP_REF_PARAM, MP_SUBSCRIBED_PARAM, readSubscribedParams } from "@/lib/meta-pixel";
import { findPlan, subscriptionPlans } from "@/lib/plans";

const SENT_KEY = "leadta:meta-subscribe:";
const PIXEL_WAIT_MS = 10_000;
const inFlight = new Set<string>();

/** Waits for the pixel (its script loads afterInteractive, after hydration), then sends the event; gives up when it never loads (ad blocker). */
function sendWhenReady(ref: string, send: () => void) {
  const started = Date.now();
  const timer = window.setInterval(() => {
    if (typeof window.fbq === "function") {
      window.clearInterval(timer);
      send();
      try { window.localStorage.setItem(SENT_KEY + ref, "1"); } catch { /* storage blocked: the in-flight set still covers this page view */ }
    } else if (Date.now() - started > PIXEL_WAIT_MS) {
      window.clearInterval(timer);
      inFlight.delete(ref);
    }
  }, 200);
}

/** Back from Mercado Pago with an authorized subscription (?mp_subscribed=<plan>&mp_ref=<preapproval id>): sends Subscribe and Purchase once, then cleans the URL. */
export function MetaPixelSubscribe() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    const params = new URLSearchParams(search);
    const found = readSubscribedParams(params);
    if (!found) return;
    const { planId, ref } = found;
    params.delete(MP_SUBSCRIBED_PARAM);
    params.delete(MP_REF_PARAM);
    const rest = params.toString();
    router.replace(rest ? `${pathname}?${rest}` : pathname, { scroll: false });

    let alreadySent = false;
    try { alreadySent = window.localStorage.getItem(SENT_KEY + ref) !== null; } catch { /* treat as not sent */ }
    if (alreadySent || inFlight.has(ref)) return;
    inFlight.add(ref);
    const plan = findPlan(subscriptionPlans, planId); // plans outside the catalog (custom) are sent without value
    sendWhenReady(ref, () => {
      trackMetaEvent("Subscribe", { content_ids: [planId], ...(plan ? { value: plan.priceArs, currency: "ARS" } : {}) }, ref);
      // Purchase of the first charge; the server (Conversions API) sends the same event_id "sub_<preapproval id>" so Meta deduplicates them.
      if (plan) trackMetaEvent("Purchase", { value: plan.priceArs, currency: "ARS", content_name: plan.name, content_ids: [planId], content_type: "product", num_items: 1 }, `sub_${ref}`);
    });
  }, [pathname, router, search]);

  return null;
}
