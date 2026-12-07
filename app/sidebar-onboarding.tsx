"use client";

import { useId, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, Clock } from "lucide-react";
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

const ROW = "group flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left no-underline transition-colors duration-150 hover:bg-(--ash-50) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-950)";

type StepState = "done" | "current" | "todo";

/** Marca del paso: check verde si está completo, anillo si falta. El número ya lo dice la etiqueta "Paso N". */
function Mark({ state }: { state: StepState }) {
  const base = "grid size-[18px] shrink-0 place-items-center rounded-full";
  if (state === "done") return <span aria-hidden="true" className={`${base} bg-(--lime) text-(color:--ash-950)`}><Check size={12} strokeWidth={3} /></span>;
  if (state === "current") return <span aria-hidden="true" className={`${base} border-2 border-(color:--ash-950)`} />;
  return <span aria-hidden="true" className={`${base} border border-(color:--ash-300)`} />;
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
    { key: "business", href: business ? "/negocios" : "/negocios?nuevo=1", label: t("stepBusiness") },
    { key: "channel", href: "/integraciones", label: t("stepChannel") },
    { key: "leads", href: "/leadtita", label: t("stepLeads") },
  ] as const;

  return (
    <li data-sidebar-onboarding="" className="pb-1.5 min-[901px]:[.side-nav[data-collapsed=true]_&]:hidden min-[901px]:[html[data-side-nav-boot-collapsed]_.side-nav:not([data-collapsed])_&]:hidden">
      <section aria-label={t("title")}>
        <button type="button" aria-expanded={open} aria-controls={panelId} className="flex h-8 w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-xs font-semibold text-(color:--muted) hover:bg-(--ash-50) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-950)" onClick={() => writeOpen(!open)}>
          <span className="min-w-0 flex-1 truncate">{t("title")}</span>
          <span className="shrink-0 tabular-nums text-(color:--ash-700)" data-onboarding-count="">{t("progress", { done: doneCount, total: done.length })}</span>
          <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" className={`shrink-0 transition-transform duration-150 motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
        </button>
        {open ? (
          <ol id={panelId} className="m-0 grid list-none gap-px p-0 pt-0.5">
            {steps.map((step, index) => {
              const state: StepState = done[index] ? "done" : index === currentIndex ? "current" : "todo";
              return (
                <li key={step.key}>
                  <Link href={step.href} data-onboarding-step={index + 1} data-state={state} aria-current={state === "current" ? "step" : undefined} className={`${ROW}${state === "current" ? " bg-[color-mix(in_srgb,var(--lime)_32%,var(--paper))] hover:bg-[color-mix(in_srgb,var(--lime)_45%,var(--paper))]" : ""}`} onClick={onNavigate}>
                    <Mark state={state} />
                    <span className="w-12 shrink-0 text-[11px] text-(color:--muted)">{t("step", { n: index + 1 })}{state === "done" ? <span className="sr-only"> ({t("completed")})</span> : null}</span>
                    <span className={`min-w-0 flex-1 truncate text-[13px] text-(color:--ink) ${state === "done" ? "font-medium" : "font-semibold"}`}>{step.label}</span>
                  </Link>
                </li>
              );
            })}
            <li>
              <Link href="/lead-suite" data-onboarding-step="later" className={ROW} onClick={onNavigate}>
                <span aria-hidden="true" className="grid size-[18px] shrink-0 place-items-center rounded-full bg-(--ash-150) text-(color:--ash-700)"><Clock size={11} strokeWidth={2.2} /></span>
                <span className="w-12 shrink-0 text-[11px] text-(color:--muted)">{t("later")}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-(color:--ink)">{t("laterLabel")}</span>
              </Link>
            </li>
          </ol>
        ) : null}
      </section>
    </li>
  );
}
