"use client";

import { useId, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Check, ChevronDown, Clock } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { readBusinessCache, subscribeBusinesses, useActiveBusinessId } from "@/app/active-business";
import { useTeamAccess } from "@/app/team-access";
import { useOnboardingProgress } from "@/lib/client/onboarding-progress";

// Primeros pasos del sidebar: qué hacer apenas se entra. El estado sale de datos que ya existen (ver lib/client/onboarding-progress.ts).
const OPEN_KEY = "leadta.sideOnboardingOpen";
const listeners = new Set<() => void>();
let memoryOpen: "0" | "1" | null = null;

function readOpen(): "0" | "1" | null {
  try {
    const value = localStorage.getItem(OPEN_KEY);
    return value === "0" || value === "1" ? value : memoryOpen;
  } catch { return memoryOpen; }
}
function subscribeOpen(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => { listeners.delete(listener); window.removeEventListener("storage", listener); };
}
function writeOpen(next: boolean) {
  memoryOpen = next ? "1" : "0";
  try { localStorage.setItem(OPEN_KEY, memoryOpen); } catch { /* almacenamiento bloqueado: vale para esta pestaña */ }
  listeners.forEach((listener) => listener());
}

const FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-950)";
const ROW = `flex h-7 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left no-underline transition-colors duration-150 hover:bg-(--ash-50) ${FOCUS}`;

type StepState = "done" | "current" | "todo";

/** Marca del paso: check lime si está completo, número sobre lime el actual, número en anillo gris los que siguen. */
function Mark({ state, n }: { state: StepState; n: number }) {
  const base = "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold tabular-nums";
  if (state === "done") return <span aria-hidden="true" className={`${base} bg-(--lime) text-(color:--ash-950)`}><Check size={12} strokeWidth={3} /></span>;
  if (state === "current") return <span aria-hidden="true" className={`${base} bg-(--lime) text-(color:--ash-950) shadow-[inset_0_0_0_1px_var(--lime-dark)]`}>{n}</span>;
  return <span aria-hidden="true" className={`${base} border border-(color:--ash-300) text-(color:--ash-600)`}>{n}</span>;
}

export function SidebarOnboarding({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations("SidebarOnboarding");
  const panelId = useId();
  const access = useTeamAccess();
  const activeId = useActiveBusinessId();
  const list = useSyncExternalStore(subscribeBusinesses, readBusinessCache, () => null);
  const stored = useSyncExternalStore(subscribeOpen, readOpen, () => null);
  // Solo el dueño de la cuenta configura negocio y canales; admins y vendedores no ven los pasos.
  const visible = access.loaded && access.canBilling && list !== null;
  const progress = useOnboardingProgress(activeId, visible);
  if (!visible || !list) return null;

  const business = list.businesses.find((item) => item.id === activeId) ?? list.businesses[0];
  const businessDone = Boolean(business) && (!business.onboardingStep || business.onboardingStep === "done");
  const done = [businessDone, progress.channel === true, progress.contacted === true];
  const doneCount = done.filter(Boolean).length;
  const currentIndex = done.findIndex((value) => !value);
  const open = stored ? stored === "1" : doneCount < done.length;

  const steps = [
    { key: "business", href: business ? "/negocios" : "/negocios?nuevo=1", label: t("stepBusiness"), hint: t("hintBusiness"), cta: business ? t("ctaBusinessResume") : t("ctaBusiness") },
    { key: "channel", href: "/integraciones", label: t("stepChannel"), hint: t("hintChannel"), cta: t("ctaChannel") },
    { key: "leads", href: "/leadtita", label: t("stepLeads"), hint: t("hintLeads"), cta: t("ctaLeads") },
  ] as const;
  const progressText = t("progress", { done: doneCount, total: done.length });

  return (
    <li data-sidebar-onboarding="" className="pb-1.5 min-[901px]:[.side-nav[data-collapsed=true]_&]:hidden min-[901px]:[html[data-side-nav-boot-collapsed]_.side-nav:not([data-collapsed])_&]:hidden">
      <section aria-labelledby={`${panelId}-title`}>
        <button type="button" aria-expanded={open} aria-controls={panelId} className={`grid w-full gap-1 rounded-lg border-0 bg-transparent px-2 pt-1 pb-1.5 text-left hover:bg-(--ash-50) ${FOCUS}`} onClick={() => writeOpen(!open)}>
          <span className="flex items-center gap-2">
            <span id={`${panelId}-title`} className="min-w-0 flex-1 truncate text-xs font-semibold text-(color:--ink)">{t("title")}</span>
            <span className="shrink-0 text-[11px] font-medium tabular-nums text-(color:--muted)" data-onboarding-count="">{progressText}</span>
            <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" className={`shrink-0 text-(color:--muted) transition-transform duration-150 motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
          </span>
          {/* Barra segmentada: un tramo por paso, lime el hecho. El texto "N de 3" ya lo dice para lectores de pantalla. */}
          <span aria-hidden="true" className="grid grid-cols-3 gap-1">
            {done.map((value, index) => <span key={index} className={`h-1 rounded-full ${value ? "bg-(--lime-dark)" : index === currentIndex ? "bg-[color-mix(in_srgb,var(--lime)_55%,var(--ash-200))]" : "bg-(--ash-200)"}`} />)}
          </span>
        </button>
        {open ? (
          <ol id={panelId} className="m-0 grid list-none gap-0.5 p-0 pt-0.5">
            {steps.map((step, index) => {
              const state: StepState = done[index] ? "done" : index === currentIndex ? "current" : "todo";
              const srStep = <span className="sr-only">{t("step", { n: index + 1 })}: </span>;
              if (state === "current") {
                // Paso actual: el único desplegado, con qué hacer y un botón directo a la acción.
                return (
                  <li key={step.key} className="my-0.5 grid gap-2 rounded-xl border border-(color:--line) bg-(--paper) p-2.5 shadow-[0_1px_2px_rgb(32_35_32/0.06)]">
                    <div className="flex items-start gap-2">
                      <Mark state={state} n={index + 1} />
                      <div className="grid min-w-0 gap-0.5">
                        <p className="m-0 text-[13px] leading-5 font-semibold text-(color:--ink)">{srStep}{step.label}</p>
                        <p className="m-0 text-xs leading-4 text-pretty text-(color:--muted)">{step.hint}</p>
                      </div>
                    </div>
                    <Link href={step.href} data-onboarding-step={index + 1} data-state={state} aria-current="step" className={`flex h-8 items-center justify-center gap-1.5 rounded-lg border border-(color:--lime-dark) bg-(--lime) px-3 text-[13px] font-semibold text-(color:--ash-950) no-underline transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--lime)_70%,var(--lime-dark))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ash-950)`} onClick={onNavigate}>
                      {step.cta}
                      <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />
                    </Link>
                  </li>
                );
              }
              return (
                <li key={step.key}>
                  <Link href={step.href} data-onboarding-step={index + 1} data-state={state} className={ROW} onClick={onNavigate}>
                    <Mark state={state} n={index + 1} />
                    <span className={`min-w-0 flex-1 truncate text-[13px] ${state === "done" ? "font-medium text-(color:--muted)" : "font-medium text-(color:--ash-700)"}`}>
                      {srStep}{step.label}{state === "done" ? <span className="sr-only"> ({t("completed")})</span> : null}
                    </span>
                  </Link>
                </li>
              );
            })}
            <li className="mt-0.5 border-t border-(color:--line) pt-0.5">
              <Link href="/lead-suite" data-onboarding-step="later" className={ROW} onClick={onNavigate}>
                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-(--ash-150) text-(color:--ash-700)"><Clock size={11} strokeWidth={2.2} /></span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-(color:--ash-700)">
                  <span className="text-(color:--muted)">{t("later")}: </span>{t("laterLabel")}
                </span>
              </Link>
            </li>
          </ol>
        ) : null}
      </section>
    </li>
  );
}
