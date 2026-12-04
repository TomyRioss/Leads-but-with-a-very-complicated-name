"use client";

import { useCallback, useEffect } from "react";
import { AppSidebar } from "@/app/app-sidebar";
import type { ComponentProps } from "react";
import { useRouter } from "@/i18n/navigation";
import { getSession, invalidateSession, useSessionRevalidation, useSidebarUser, type SessionResult } from "@/lib/client/session";

/** AppSidebar con la sesión resuelta en el cliente vía getSession (lib/client/session.ts); lo usan Lead Suite y Leadtita (`active`). */
export function LeadSuiteSidebar({ active = "leadSuite" }: { active?: ComponentProps<typeof AppSidebar>["active"] }) {
  const router = useRouter();
  // Cuenta y créditos salen del store de sesión compartido (una sola /api/auth/me por pestaña): al navegar se ven ya, sin esqueleto.
  const user = useSidebarUser();
  const leaveIfSignedOut = useCallback((payload: SessionResult) => { if (!payload.user) router.replace("/"); }, [router]);

  useEffect(() => {
    let current = true;
    getSession().then((payload) => { if (current) leaveIfSignedOut(payload); }).catch(() => undefined);
    return () => { current = false; };
  }, [leaveIfSignedOut]);
  useSessionRevalidation(leaveIfSignedOut);

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    invalidateSession();
    router.replace("/");
  }

  // Always mounted: skeleton while the session loads, so the layout never jumps.
  return <AppSidebar active={active} user={user} onSignOut={signOut} />;
}
