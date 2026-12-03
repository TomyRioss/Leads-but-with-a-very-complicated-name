"use client";

import { useCallback, useEffect, useRef } from "react";
import { useLocale } from "next-intl";
import { AuthForm } from "@/app/auth-form";
import { getPathname } from "@/i18n/navigation";
import { getSession } from "@/lib/client/session";

/**
 * `?next=` return path: only same-origin relative paths ("/…", never "//…" or with backslashes or control chars).
 * Anything else is ignored and the user lands on /leadtita.
 */
function safeNextPath(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return null;
  }
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

/** Destino tras entrar sin `?next=`: la app. */
export function afterAuthPath(locale: string) {
  return getPathname({ href: "/leadtita", locale });
}

/** /login and /register: the same AuthForm /buscar shows as its gate, with a real URL per mode. */
export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const locale = useLocale();
  const paths = { login: getPathname({ href: "/login", locale }), register: getPathname({ href: "/register", locale }) };
  // Read once on mount: switching login/register rewrites the URL and drops the query.
  const next = useRef<string | null>(null);

  // Destino al entrar: ?next= manda; si no, la app.
  const home = useCallback(async () => next.current ?? afterAuthPath(locale), [locale]);

  // Already signed in: straight to the app (or the requested return path).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const invite = params.get("invite");
    // Con invitación y sesión previa: a la pantalla de la invitación, que la acepta.
    next.current = safeNextPath(params.get("next")) ?? (invite ? `${getPathname({ href: "/teams/join", locale })}?token=${encodeURIComponent(invite)}` : null);
    void getSession().then(async (session) => { if (session.user) window.location.replace(await home()); });
  }, [home, locale]);

  // Full navigation (like /buscar's reload) so the app starts from the new session cookie.
  return <AuthForm initialMode={mode} paths={paths} onAuthenticated={() => void home().then((path) => window.location.assign(path))} />;
}
