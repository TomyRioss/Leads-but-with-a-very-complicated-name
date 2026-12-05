"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { isForActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { useTranslations } from "next-intl";
import { Loader2, Megaphone, Send, Sparkles, Users } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { CampaignsStep, CompetitorGroup, CompetitorList } from "@/app/[locale]/explorar/explore-steps";
import { BusinessAnalysisCard } from "./business-analysis";
import { TemplatesView } from "./templates-view";
import { ExploreInput } from "@/app/landing/explore-input";
import { splitCompetitors } from "@/lib/explore/types";
import type { Business, SalesCampaign } from "@/lib/workspace/types";
import {
  EmptyState, ErrorBanner, FOCUS, LoadingState, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson, useErrorMessage,
} from "@/app/workspace/workspace-ui";


const SUMMARY_CARD = "min-w-0 rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-7";
const CHIP = "rounded-full bg-(--ash-150) px-2 py-0.5 text-[11px] font-semibold text-(color:--ash-700)";

function clampFit(fit: number): number {
  return Math.max(0, Math.min(100, Math.round(Number(fit) || 0)));
}

/**
 * Resumen del negocio activo. Arriba, a ancho completo: "Rubros que mejor van" (grilla de barras) y el análisis de Leadta (solo con campañas); abajo,
 * Competidores (Locales / Internacionales) con una grilla de más columnas. No interactivo salvo "¿Los datos están mal?" del análisis (edita la ficha del negocio).
 */
function BusinessSummary({ business, campaigns, onBusinessSaved }: { business: Business; campaigns: SalesCampaign[]; onBusinessSaved: (business: Business) => void }) {
  const t = useTranslations("Workspace.campaigns");
  const groups = splitCompetitors(business.competitors);
  const segments = useMemo(() => [...campaigns].sort((a, b) => b.fit - a.fit), [campaigns]);
  return (
    <section aria-label={t("businessSummary", { name: business.name })} className="mb-8 grid gap-4">
      {segments.length ? (
        <>
          <div className={SUMMARY_CARD}>
            <h2 className="text-base font-semibold tracking-tight">{t("segmentsTitle")}</h2>
            <p className="mt-1 text-sm text-(color:--muted)">{t("segmentsIntro")}</p>
            <ol aria-label={t("segmentsTitle")} className="mt-5 grid gap-x-10 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              {segments.map((campaign) => {
                const fit = clampFit(campaign.fit);
                return (
                  <li key={campaign.id} className="min-w-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{campaign.name}</span>
                      <span className="shrink-0 text-xs text-(color:--ash-700) tabular-nums">{t("segmentFit", { fit })}</span>
                    </div>
                    <span className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-(--ash-150)" aria-hidden="true">
                      <span className="block h-full rounded-full bg-(--lime-dark)" style={{ width: `${fit}%` }} />
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
          <BusinessAnalysisCard key={business.id} business={business} onBusinessSaved={onBusinessSaved} />
        </>
      ) : null}
      <div className={SUMMARY_CARD}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight">{t("competitorsTitle")}</h2>
          <span className={CHIP}>{t("competitorsCount", { count: business.competitors.length })}</span>
        </div>
        {groups.scoped ? (
          <>
            <CompetitorGroup title={t("competitorsLocal")} items={groups.local} />
            <CompetitorGroup title={t("competitorsInternational")} items={groups.international} />
          </>
        ) : business.competitors.length ? (
          <CompetitorList items={business.competitors} />
        ) : (
          <p className="mt-3 text-sm text-(color:--muted)">{t("competitorsEmpty")}</p>
        )}
      </div>
    </section>
  );
}

// Pestañas: la activa vive en `?tab=` (plantillas) para enlazar directo; sin `tab` es la de campañas.
const TABS = ["campanas", "plantillas"] as const;
type Tab = (typeof TABS)[number];
const TAB_BUTTON = `grid min-h-10 flex-none place-items-center rounded-md px-3.5 text-[13px] font-[560] whitespace-nowrap ${FOCUS}`;

const TAB_EVENT = "campaigns-tab-change";
const readTab = (): Tab => (new URLSearchParams(window.location.search).get("tab") === "plantillas" ? "plantillas" : "campanas");
const serverTab = (): Tab => "campanas";
function subscribeTab(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(TAB_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(TAB_EVENT, onChange);
  };
}
function writeTab(tab: Tab) {
  const url = new URL(window.location.href);
  if (tab === "campanas") url.searchParams.delete("tab");
  else url.searchParams.set("tab", tab);
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new Event(TAB_EVENT));
}

// Preselección inicial: ?campaign= de la URL, luego la campaña con propuestas más reciente, luego la primera.
function pickInitialCampaign(list: SalesCampaign[], urlId: string): string {
  if (urlId && list.some((item) => item.id === urlId)) return urlId;
  let best: SalesCampaign | null = null;
  let bestTime = -Infinity;
  for (const item of list) {
    if (!item.proposalCount) continue; // 0 o null (sin contar)
    const time = Date.parse(item.created);
    const value = Number.isNaN(time) ? -Infinity : time;
    if (!best || value > bestTime) { best = item; bestTime = value; }
  }
  return best?.id ?? list[0]?.id ?? "";
}

export function CampaignsView() {
  const t = useTranslations("Workspace.campaigns");
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Las campañas son las del negocio activo (el servidor resuelve cuál); no hay filtro por URL.
  const businessId = useActiveBusinessId();
  const campaignParam = searchParams.get("campaign") ?? "";
  const tab = useSyncExternalStore(subscribeTab, readTab, serverTab);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const [campaigns, setCampaigns] = useState<SalesCampaign[] | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const campaignsRequest = useRef(0);

  // Cambiar de negocio descarta campañas y avisos del anterior y cierra ?campaign= (era de otro negocio).
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setCampaigns(null);
    setSelectedId("");
    setGenerateError("");
    setError("");
  }
  const previousBusiness = useRef(businessId);
  useEffect(() => {
    const previous = previousBusiness.current;
    previousBusiness.current = businessId;
    // "" -> id es el negocio que termina de resolverse al cargar: no cierra un ?campaign= abierto por enlace.
    if (previous && previous !== businessId && searchParams.get("campaign")) router.replace("/campanas");
  }, [businessId, router, searchParams]);

  const load = useCallback(async () => {
    const request = ++campaignsRequest.current;
    setError("");
    setGenerateError("");
    setCampaigns(null);
    // Independientes: en paralelo. Los negocios solo dan el nombre y la ficha del negocio activo.
    const [campaignsResult, businessesResult] = await Promise.all([
      requestJson<{ campaigns: SalesCampaign[]; businessId?: string }>("/api/sales-campaigns"),
      requestJson<{ businesses: Business[] }>("/api/businesses"),
    ]);
    // Respuesta de otro negocio (cambio en vuelo): se descarta, la carga del nuevo ya está en curso.
    if (request !== campaignsRequest.current || (campaignsResult.ok && !isForActiveBusiness(businessId, campaignsResult.data.businessId))) return;
    if (!campaignsResult.ok && campaignsResult.status === 401) return router.replace("/");
    if (businessesResult.ok) setBusinesses(businessesResult.data.businesses ?? []);
    if (!campaignsResult.ok) return setError(errorMessage(campaignsResult.error, campaignsResult.status, t("errLoad")));
    const list = campaignsResult.data.campaigns ?? [];
    setCampaigns(list);
    setSelectedId((current) => (list.some((item) => item.id === current) ? current : pickInitialCampaign(list, campaignParam)));
  }, [businessId, campaignParam, errorMessage, router, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function generateCampaigns() {
    if (!businessId || generating) return;
    setGenerating(true);
    setGenerateError("");
    const result = await requestJson<{ campaigns: SalesCampaign[]; generated: boolean }>("/api/sales-campaigns/generate", {
      method: "POST",
      body: JSON.stringify({ business: businessId }),
    });
    setGenerating(false);
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setGenerateError(errorMessage(result.error, result.status, t("errGenerate")));
    }
    const list = result.data.campaigns ?? [];
    setCampaigns(list);
    setSelectedId(pickInitialCampaign(list, campaignParam));
  }

  const business = businessId ? businesses.find((item) => item.id === businessId) ?? null : null;

  // Patrón tablist: izquierda/derecha e Inicio/Fin mueven el foco y activan la pestaña.
  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const index = TABS.indexOf(tab);
    let next: Tab | undefined;
    if (event.key === "ArrowRight") next = TABS[(index + 1) % TABS.length];
    else if (event.key === "ArrowLeft") next = TABS[(index - 1 + TABS.length) % TABS.length];
    else if (event.key === "Home") next = TABS[0];
    else if (event.key === "End") next = TABS[TABS.length - 1];
    if (!next) return;
    event.preventDefault();
    writeTab(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <section aria-labelledby="campaigns-title">
      <h1 id="campaigns-title" className="sr-only">{t("title")}</h1>
      <div role="tablist" aria-label={t("tabsLabel")} className="filter-segments mb-6" onKeyDown={onTabKey}>
        {TABS.map((item) => (
          <button
            key={item}
            ref={(node) => { tabRefs.current[item] = node; }}
            type="button"
            role="tab"
            id={`campaigns-tab-${item}`}
            aria-selected={tab === item}
            aria-controls={`campaigns-panel-${item}`}
            tabIndex={tab === item ? 0 : -1}
            className={`${TAB_BUTTON} ${tab === item ? "bg-(--lime) font-bold text-(color:--ink) shadow-[inset_0_0_0_1px_var(--lime-dark)]" : "text-(color:--ash-700) hover:bg-(--ash-100) hover:text-(color:--ink)"}`}
            onClick={() => writeTab(item)}
          >
            {t(item === "campanas" ? "tabCampaigns" : "tabTemplates")}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="campaigns-panel-campanas" aria-labelledby="campaigns-tab-campanas" hidden={tab !== "campanas"}>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {!campaigns && !error ? <LoadingState label={t("loading")} /> : null}
      {campaigns && business ? <BusinessSummary business={business} campaigns={campaigns} onBusinessSaved={(saved) => setBusinesses((current) => current.map((item) => (item.id === saved.id ? saved : item)))} /> : null}
      {campaigns && campaigns.length === 0 && !business ? (
        <EmptyState Icon={Megaphone} title={t("emptyTitle")} text={t("emptyText")}><ExploreInput inline /></EmptyState>
      ) : null}
      {campaigns && campaigns.length === 0 && business ? (
        <>
          {generateError ? <ErrorBanner message={generateError} /> : null}
          <EmptyState Icon={Megaphone} title={t("emptyBusinessTitle", { name: business.name })} text={t("emptyBusinessText")}>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" className={PRIMARY_BUTTON} disabled={generating} aria-busy={generating} onClick={() => void generateCampaigns()}>
                {generating
                  ? <><Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("generating")}</>
                  : <><Sparkles size={16} aria-hidden="true" />{t("generate")}</>}
              </button>
              <Link href="/explorar" className={SECONDARY_BUTTON}>{t("analyzeInExplore")}</Link>
            </div>
          </EmptyState>
        </>
      ) : null}

      {campaigns?.length ? (
        <CampaignsStep
          campaigns={campaigns}
          selectedId={selectedId}
          onSelect={setSelectedId}
          extra={(campaign) => {
            const item = campaign as SalesCampaign;
            return (
              <span className="mt-auto block pt-4">
                <span className="flex flex-wrap items-center gap-2 border-t border-(color:--ash-150) pt-3 text-xs text-(color:--ash-700)">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-(color:--ink)"><Users size={14} aria-hidden="true" />{t("leadCount", { count: item.leadCount })}</span>
                  {item.proposalCount !== null ? <span className="inline-flex items-center gap-1.5 font-semibold text-(color:--ink)"><Send size={14} aria-hidden="true" />{t("proposalCount", { count: item.proposalCount })}</span> : null}
                </span>
              </span>
            );
          }}
        />
      ) : null}
      </div>

      {tab === "plantillas" ? (
        <div role="tabpanel" id="campaigns-panel-plantillas" aria-labelledby="campaigns-tab-plantillas">
          <TemplatesView />
        </div>
      ) : null}
    </section>
  );
}
