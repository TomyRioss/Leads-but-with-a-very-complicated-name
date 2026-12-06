"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { trackMetaEvent } from "@/lib/client/meta-pixel";
import { MP_REF_PARAM, MP_SUBSCRIBED_PARAM } from "@/lib/meta-pixel";

/** App Router navigations do not reload the page: sends PageView on every client route change. The first render is skipped because the init snippet already sent it. */
export function MetaPixelPageView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // The Subscribe params are removed from the URL right after the event is sent (MetaPixelSubscribe): that cleanup is not a new page view.
  const clean = new URLSearchParams(searchParams.toString());
  clean.delete(MP_SUBSCRIBED_PARAM);
  clean.delete(MP_REF_PARAM);
  const search = clean.toString();
  const last = useRef<string | null>(null);

  useEffect(() => {
    const route = `${pathname}?${search}`;
    const previous = last.current;
    last.current = route;
    if (previous === null || previous === route) return;
    trackMetaEvent("PageView");
  }, [pathname, search]);

  return null;
}
