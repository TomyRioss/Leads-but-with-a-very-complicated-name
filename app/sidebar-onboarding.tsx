"use client";

import { useId, useRef, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { readBusinessCache, subscribeBusinesses, useActiveBusinessId } from "@/app/active-business";
import { useTeamAccess } from "@/app/team-access";
import { Popover, usePopover } from "@/app/ui/popover";
import { useOnboardingProgress } from "@/lib/client/onboarding-progress";

// Primeros pasos del sidebar: una sola fila (el paso que sigue) que abre la lista completa en un popover flotante,
// así no empuja la navegación ni genera scroll. Con los 3 pasos hechos no se muestra. Estado: lib/client/onboarding-progress.ts.
const FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-950)";
const ROW = `flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left no-underline transition-colors duration-150 hover:bg-(--ash-50) ${FOCUS}`;

type StepState = "done" | "current" | "todo";

/** Marca del paso: check sobre lime si está completo, número sobre lime el actual, número en anillo gris los que siguen. */
function Mark({ state, n }: { state: StepState; n: number }) {
  const base = "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold tabular-nums";
  if (state === "done") return <span aria-hidden="true" className={`${base} bg-(--lime) text-(color:--ash-950)`}><Check size={12} strokeWidth={3} /></span>;
  if (state === "current") return <span aria-hidden="true" className={`${base} bg-(--lime) text-(color:--ash-950) shadow-[inset_0_0_0_1px_var(--lime-dark)]`}>{n}</span>;
  return <span aria-hidden="true" className={`${base} border border-(color:--ash-300) text-(color:--ash-600)`}>{n}</span>;
}

export function SidebarOnboarding({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations("SidebarOnboarding");
  const titleId = useId();
  const popover = usePopover();
  const ctaRef = useRef<HTMLAnchorElement>(null);
  const access = useTeamAccess();
  const activeId = useActiveBusinessId();
  const list = useSyncExternalStore(subscribeBusinesses, readBusinessCache, () => null);
  // Solo el dueño de la cuenta configura negocio y canales; admins y vendedores no ven los pasos.
  const visible = access.loaded && access.canBilling && list !== null;
  const business = list?.businesses.find((item) => item.id === activeId) ?? list?.businesses[0];
  const progress = useOnboardingProgress(business?.id ?? "", visible);
  if (!visible || !list) return null;

  // Paso 1 = tener un negocio. (El wizard de onboarding del negocio se eliminó: su `onboardingStep` queda en "company" para siempre.)
  const done = business ? [true, progress.channel, progress.contacted] : [false, false, false];
  // Mientras algo no se sabe (cargando o pedido fallido) no se muestra: nunca un "pendiente" falso.
  if (done.some((value) => value === null)) return null;
  const currentIndex = done.findIndex((value) => !value);
  if (currentIndex === -1) return null;
  const doneCount = done.filter(Boolean).length;

  const steps = [
    { key: "business", href: business ? "/negocios" : "/negocios?nuevo=1", label: t("stepBusiness"), hint: t("hintBusiness"), cta: t("ctaBusiness") },
    { key: "channel", href: "/integraciones", label: t("stepChannel"), hint: t("hintChannel"), cta: t("ctaChannel") },
    { key: "leads", href: "/leadtita", label: t("stepLeads"), hint: t("hintLeads"), cta: t("ctaLeads") },
  ] as const;
  const current = steps[currentIndex];
  const progressText = t("progress", { done: doneCount, total: steps.length });
  const navigate = () => { popover.close(); onNavigate(); };

  return (
    <li data-sidebar-onboarding="" className="min-[901px]:[.side-nav[data-collapsed=true]_&]:hidden min-[901px]:[html[data-side-nav-boot-collapsed]_.side-nav:not([data-collapsed])_&]:hidden">
      <button
        {...popover.triggerProps}
        type="button"
        aria-haspopup="dialog"
        className={`flex h-11 w-full min-w-0 items-center gap-2.5 rounded-[10px] border border-(color:--line) bg-transparent px-2.5 text-left transition-colors duration-150 hover:bg-(--ash-50) aria-expanded:bg-(--ash-50) min-[901px]:h-10 [@media(max-height:799px)]:h-10 ${FOCUS}`}
      >
        <Mark state="current" n={currentIndex + 1} />
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-[11px] leading-4 font-medium text-(color:--muted)">
            {t("title")} · <span data-onboarding-count="" className="tabular-nums">{progressText}</span>
          </span>
          <span className="truncate text-[13px] leading-4 font-semibold text-(color:--ink)">{current.label}</span>
        </span>
        <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" className={`shrink-0 text-(color:--muted) transition-transform duration-150 motion-reduce:transition-none ${popover.open ? "rotate-180" : ""}`} />
      </button>
      <Popover
        {...popover.popoverProps}
        role="dialog"
        aria-labelledby={titleId}
        placement="bottom-start"
        matchAnchorWidth
        initialFocus={ctaRef}
        className="w-60 rounded-[14px] border border-(color:--line) bg-(--paper) p-1.5 shadow-[0_1px_2px_rgb(32_35_32/0.06),0_12px_32px_rgb(32_35_32/0.14)]"
      >
        <div className="flex items-baseline justify-between gap-2 px-2 pt-1 pb-1.5">
          <p id={titleId} className="m-0 text-[13px] font-semibold text-(color:--ink)">{t("title")}</p>
          <span className="text-[11px] font-medium tabular-nums text-(color:--muted)">{progressText}</span>
        </div>
        <ol className="m-0 grid list-none gap-0.5 p-0">
          {steps.map((step, index) => {
            const state: StepState = done[index] ? "done" : index === currentIndex ? "current" : "todo";
            const srStep = <span className="sr-only">{t("step", { n: index + 1 })}: </span>;
            if (state === "current") {
              // Paso actual: el único con ayuda y botón directo a la acción.
              return (
                <li key={step.key} className="grid gap-2 rounded-[10px] bg-(--ash-50) p-2">
                  <div className="flex items-start gap-2">
                    <Mark state={state} n={index + 1} />
                    <div className="grid min-w-0 gap-0.5">
                      <p className="m-0 text-[13px] leading-5 font-semibold text-(color:--ink)">{srStep}{step.label}</p>
                      <p className="m-0 text-xs leading-4 text-pretty text-(color:--muted)">{step.hint}</p>
                    </div>
                  </div>
                  <Link ref={ctaRef} href={step.href} data-onboarding-step={index + 1} data-state={state} aria-current="step" className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-(color:--lime-dark) bg-(--lime) px-3 text-[13px] font-semibold text-(color:--ash-950) no-underline transition-colors duration-150 hover:bg-(--lime-dark) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ash-950)" onClick={navigate}>
                    {step.cta}
                    <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />
                  </Link>
                </li>
              );
            }
            return (
              <li key={step.key}>
                <Link href={step.href} data-onboarding-step={index + 1} data-state={state} className={ROW} onClick={navigate}>
                  <Mark state={state} n={index + 1} />
                  <span className={`min-w-0 flex-1 truncate text-[13px] font-medium ${state === "done" ? "text-(color:--muted) line-through decoration-(color:--ash-300)" : "text-(color:--ash-700)"}`}>
                    {srStep}{step.label}{state === "done" ? <span className="sr-only"> ({t("completed")})</span> : null}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </Popover>
    </li>
  );
}
