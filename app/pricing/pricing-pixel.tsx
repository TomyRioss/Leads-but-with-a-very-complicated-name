"use client";

import { useEffect } from "react";
import type { ComponentProps } from "react";
import { trackMetaEvent } from "@/lib/client/meta-pixel";

const PIXEL_WAIT_MS = 10_000;

/** Meta Pixel ViewContent when the plans page loads (public /pricing and in-app /planes). Renders nothing. */
export function PlansViewContent() {
  useEffect(() => {
    // The pixel script loads afterInteractive, so it may not exist yet at the first tick: retry until it sends, then give up (ad blocker).
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (trackMetaEvent("ViewContent", { content_name: "Planes" }) || Date.now() - started > PIXEL_WAIT_MS) window.clearInterval(timer);
    }, 200);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}

/** WhatsApp link of the Custom plan: sends the Meta Pixel Contact event on click (the link still opens as usual). */
export function CustomPlanLink(props: ComponentProps<"a">) {
  return <a {...props} onClick={() => trackMetaEvent("Contact")} />;
}
