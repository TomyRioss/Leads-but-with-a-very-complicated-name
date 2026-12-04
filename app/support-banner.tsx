"use client";

import { useEffect, useRef, useState } from "react";
import { LifeBuoy, LoaderCircle, LogOut } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { routing } from "@/i18n/routing";
import { getSession } from "@/lib/client/session";
import { SUPPORT_FLAG_COOKIE, hasCookie, supportMinutesLeft } from "@/lib/support-mode";

const HEIGHT_VAR = "--campaign-banner-h";

/** Borra la cookie-bandera (el servidor también la borra; esto evita redirecciones en bucle si quedó huérfana). */
const clearFlag = () => { document.cookie = `${SUPPORT_FLAG_COOKIE}=; max-age=0; path=/`; };

type Active = { name: string; expiresAt: number };

/** Franja fija del Modo Apoyo. Sin la cookie-bandera no hace ninguna request; la autoridad real es el servidor (/api/auth/me). */
export function SupportBanner() {
  const t = useTranslations("SupportMode");
  const locale = useLocale();
  const ownerPath = `${locale === routing.defaultLocale ? "" : `/${locale}`}/owner?s=usuarios`;
  const [active, setActive] = useState<Active | null>(null);
  const [minutes, setMinutes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!hasCookie(document.cookie, SUPPORT_FLAG_COOKIE)) return;
    let current = true;
    void getSession().then((session) => {
      if (!current || !session.ok) return;
      if (session.user && session.support) {
        setActive({ name: String(session.user.name || session.user.email), expiresAt: Date.parse(session.support.expiresAt) });
      } else if (session.user?.role === "owner") {
        // El servidor ya devolvió la sesión del owner (el token de apoyo venció): de vuelta al panel.
        clearFlag();
        if (!window.location.pathname.endsWith("/owner")) window.location.assign(ownerPath);
      }
    }, () => {});
    return () => { current = false; };
  }, [ownerPath]);

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const left = Math.floor((active.expiresAt - Date.now()) / 1000);
      if (left <= 0) { clearFlag(); window.location.assign(ownerPath); }
      else setMinutes(supportMinutesLeft(left));
    };
    tick();
    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, [active, ownerPath]);

  // Los shells fijos se acomodan debajo con la misma variable que usa la franja de campañas (que no se muestra en Modo Apoyo).
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const root = document.documentElement;
    const sync = () => root.style.setProperty(HEIGHT_VAR, `${node.offsetHeight}px`);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => { observer.disconnect(); root.style.removeProperty(HEIGHT_VAR); };
  }, [active]);

  async function exit() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch("/api/auth/support/exit", { method: "POST", cache: "no-store" });
      if (response.ok || response.status === 401) {
        clearFlag();
        window.location.assign(ownerPath);
        return;
      }
    } catch {
      // Falla de red: se muestra el error y el botón sigue disponible.
    }
    setBusy(false);
    setFailed(true);
  }

  if (!active) return null;
  return (
    <aside ref={ref} className="sticky top-0 z-50 flex flex-wrap items-center gap-x-4 gap-y-2 bg-(--ash-950) px-4 py-2 text-[13px] leading-snug text-(color:--ash-100) sm:px-6" aria-label={t("region")}>
      <LifeBuoy size={16} className="flex-none text-(color:--lime)" aria-hidden="true" />
      <p className="m-0 min-w-0 flex-1 break-words font-semibold" role="status">
        {t("banner", { name: active.name })}
        <span className="ml-2 font-normal text-(color:--ash-400)">{t("timeLeft", { minutes })}</span>
      </p>
      {failed && <span className="text-xs text-(color:--lime)" role="alert">{t("exitError")}</span>}
      <button
        type="button"
        onClick={() => void exit()}
        disabled={busy}
        className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-(--lime) px-3 text-xs font-semibold text-(color:--ash-950) hover:bg-(--lime-dark) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--lime) disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <LogOut size={14} aria-hidden="true" />}
        {busy ? t("exiting") : t("exit")}
      </button>
    </aside>
  );
}
