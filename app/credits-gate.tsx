"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, LoaderCircle, X, Zap } from "lucide-react";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { INSUFFICIENT_CREDITS_EVENT, LOW_CREDITS_THRESHOLD } from "@/lib/client/insufficient-credits";
import { getSession, useSidebarUser } from "@/lib/client/session";
import { publicPlans, subscriptionPlans } from "@/lib/plans";
import { PRIVATE } from "./trial-gate";
import { useModalDialog, DIALOG } from "./ui/use-modal-dialog";
import { useCurrentPlan } from "./pricing/current-plan";
import { ERRORS, startCheckout } from "./pricing/subscribe-button";

const SHOWN_KEY = "leadta-credits-gate-shown";
// Pantallas donde ya se está eligiendo plan o autorizando: no se interrumpe.
// Páginas con la app (sidebar) que TrialGate no lista.
const APP_PATHS = [...PRIVATE, "/crm", "/conectores", "/plantillas", "/historial", "/teams"];
const SKIP = ["/planes", "/pricing", "/oauth/authorize", "/onboarding"];

/** Aviso de saldo bajo: una vez por sesión al cargar la app con menos de 10 créditos, y siempre que una acción falla por créditos insuficientes. */
export function CreditsGate() {
  const pathname = usePathname();
  const user = useSidebarUser();
  const [open, setOpen] = useState(false);
  const watch = APP_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`)) && !SKIP.some((path) => pathname.startsWith(path));
  const credits = user?.credits;
  const ownerRef = useRef(false);

  // Quien opera en un negocio ajeno ve el saldo del dueño: no es quien paga.
  useEffect(() => {
    if (!watch) return;
    let ignore = false;
    getSession().then((session) => {
      if (ignore || !session.user) return;
      const owner = session.user.kind !== "member" && session.memberships.length === 0;
      ownerRef.current = owner;
      if (!owner || !(session.user.credits < LOW_CREDITS_THRESHOLD)) return;
      try {
        if (sessionStorage.getItem(SHOWN_KEY)) return;
        sessionStorage.setItem(SHOWN_KEY, "1");
      } catch { /* sin sessionStorage: se muestra igual */ }
      setOpen(true);
    }, () => {});
    return () => { ignore = true; };
  }, [watch]);

  useEffect(() => {
    const onInsufficient = () => { if (ownerRef.current) setOpen(true); };
    window.addEventListener(INSUFFICIENT_CREDITS_EVENT, onInsufficient);
    return () => window.removeEventListener(INSUFFICIENT_CREDITS_EVENT, onInsufficient);
  }, []);

  const close = useCallback(() => setOpen(false), []);
  return open ? <CreditsDialog credits={credits} onClose={close} /> : null;
}

function CreditsDialog({ credits, onClose }: { credits: number | undefined; onClose: () => void }) {
  const t = useTranslations("CreditsGate");
  const tp = useTranslations("Pricing");
  const locale = useLocale();
  const router = useRouter();
  const ref = useModalDialog(onClose);
  const currentPlan = useCurrentPlan();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const number = new Intl.NumberFormat(locale);

  async function pay(planId: string) {
    setBusy(planId);
    setError("");
    const result = await startCheckout(planId);
    if (result === "login") return router.push("/login");
    if (result === "redirect") return;
    setError(ERRORS[result.error] ? tp(ERRORS[result.error]) : t("error"));
    setBusy("");
  }

  return (
    <dialog ref={ref} aria-labelledby="credits-gate-title" className={`${DIALOG} w-[min(680px,calc(100vw-32px))]!`} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="grid gap-5 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="grid size-10 flex-none place-items-center rounded-[10px] bg-(--lime) text-(color:--ink)" aria-hidden="true"><Zap size={18} /></span>
          <div className="min-w-0 flex-1">
            <h2 id="credits-gate-title" className="m-0 text-[21px] font-[650] leading-tight tracking-[-0.03em]">{t("title")}</h2>
            <p className="mt-1 text-sm leading-normal text-(color:--muted)">{credits !== undefined && credits > 0 ? t("introLow", { credits }) : t("intro")}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("close")} className="grid size-11 flex-none cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(color:--muted) hover:bg-(--ash-100) hover:text-(color:--ink) focus-visible:outline-0 focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--lime)_45%,transparent)]"><X size={18} aria-hidden="true" /></button>
        </div>
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
          {publicPlans(subscriptionPlans).map((plan) => {
            const current = currentPlan === plan.id;
            return (
              <li key={plan.id} data-plan={plan.id} className={`grid content-start gap-3 rounded-xl border p-4 ${plan.featured ? "border-(--lime-dark) bg-(--ash-50)" : "border-(color:--line) bg-(--paper)"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="m-0 text-lg font-[680] tracking-[-0.02em]">{plan.name}</h3>
                  {current ? <span className="rounded-full bg-(--ash-950) px-2 py-0.5 text-xs font-semibold text-(--lime)">{t("current")}</span> : plan.featured ? <span className="rounded-full bg-(--lime) px-2 py-0.5 text-xs font-semibold text-(color:--ash-950)">{t("featured")}</span> : null}
                </div>
                <p className="m-0 text-2xl font-bold tracking-tight">{tp("planPrice", { price: number.format(plan.priceArs), currency: "ARS" })}<span className="ml-1 text-sm font-medium text-(color:--muted)">{tp("perMonth")}</span></p>
                <ul className="m-0 grid list-none gap-1.5 p-0 text-sm">
                  {[tp("planCredits", { credits: number.format(plan.credits) }), tp("planWhatsapp", { count: number.format(plan.limits.whatsappMonthly) }), tp("planEmail", { count: number.format(plan.limits.emailMonthly) })].map((line) => (
                    <li key={line} className="flex items-start gap-2"><Check size={15} className="mt-0.5 flex-none text-(--lime-dark)" aria-hidden="true" />{line}</li>
                  ))}
                </ul>
                {current ? null : (
                  <button type="button" onClick={() => pay(plan.id)} disabled={busy !== ""} aria-busy={busy === plan.id} className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[10px] border-0 bg-(--lime) px-4 font-[inherit] text-sm font-bold text-(color:--ash-950) hover:not-disabled:bg-(--lime-dark) focus-visible:outline-0 focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--lime)_45%,transparent)] disabled:cursor-progress disabled:opacity-70">
                    {busy === plan.id ? <>{t("opening")}<LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /></> : t("subscribe", { plan: plan.name })}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {error ? <p role="alert" className="m-0 text-sm text-(color:--ink)">{error}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/planes" onClick={onClose} className="text-sm font-semibold text-(color:--muted) underline underline-offset-4 hover:text-(color:--ink)">{t("seeAll")}</Link>
          <button type="button" onClick={onClose} className="min-h-11 cursor-pointer rounded-[10px] border border-(color:--line) bg-(--paper) px-4 font-[inherit] text-sm font-semibold text-(color:--ink) hover:bg-(--ash-100) focus-visible:outline-0 focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--lime)_45%,transparent)]">{t("later")}</button>
        </div>
      </div>
    </dialog>
  );
}
