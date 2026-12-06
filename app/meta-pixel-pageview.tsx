"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { trackMetaEvent } from "@/lib/client/meta-pixel";

/** App Router navigations do not reload the page: sends PageView on every client route change. The first render is skipped because the init snippet already sent it. */
export function MetaPixelPageView() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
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
