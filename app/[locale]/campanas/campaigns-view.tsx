"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { isForActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { useTranslations } from "next-intl";
import { ArrowRight, CircleCheck, CopyX, Loader2, Megaphone, Search, Send, Sparkles, Users } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { CampaignsStep, CompetitorGroup, CompetitorList, LeadsStep } from "@/app/[locale]/explorar/explore-steps";
import { ExploreInput } from "@/app/landing/explore-input";
import { setSessionCredits } from "@/lib/client/session";
import { splitCompetitors, type ExploreLead } from "@/lib/explore/types";
import type { Lead } from "@/lib/types";
import type { Business, SalesCampaign } from "@/lib/workspace/types";
import {
  EmptyState, ErrorBanner, LoadingState, PageHeader, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson, useErrorMessage,
} from "@/app/workspace/workspace-ui";


function toExploreLead(lead: Lead): ExploreLead {
  return {
    id: lead.id,
    name: lead.name,
    category: lead.category,
    address: lead.address,
    phone: lead.phone,
    whatsapp: lead.whatsapp_status === "none" ? "" : lead.whatsapp || (lead.whatsapp_status === "verified" ? lead.phone : ""),
    email: lead.email,
    website: lead.website,
    maps_url: lead.maps_url,
    average_rating: lead.average_rating,
    review_count: lead.review_count,
  };
}

type LeadsState = { campaignId: string; leads: ExploreLead[] | null; error: string };

const SUMMARY_CARD = "min-w-0 rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-7";
const CHIP = "rounded-full bg-(--ash-150) px-2 py-0.5 text-[11px] font-semibold text-(color:--ash-700)";

function clampFit(fit: number): number {
  return Math.max(0, Math.min(100, Math.round(Number(fit) || 0)));
}

/** Resumen del negocio filtrado: competidores y, si hay campañas, rubros por encaje. No interactivo. */
function BusinessSummary({ business, campaigns }: { business: Business; campaigns: SalesCampaign[] }) {
  const t = useTranslations("Workspace.campaigns");
  const groups = splitCompetitors(business.competitors);
  const segments = useMemo(() => [...campaigns].sort((a, b) => b.fit - a.fit), [campaigns]);
  return (
    <section aria-label={t("businessSummary", { name: business.name })} className={`mb-8 grid gap-4 ${segments.length ? "lg:grid-cols-2" : ""}`}>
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
      {segments.length ? (
        <div className={SUMMARY_CARD}>
          <h2 className="text-base font-semibold tracking-tight">{t("segmentsTitle")}</h2>
          <p className="mt-1 text-sm text-(color:--muted)">{t("segmentsIntro")}</p>
          <ol aria-label={t("segmentsTitle")} className="mt-4 space-y-3">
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
      ) : null}
    </section>
  );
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
  const [campaigns, setCampaigns] = useState<SalesCampaign[] | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [leadsState, setLeadsState] = useState<LeadsState>({ campaignId: "", leads: null, error: "" });
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<{ message: string; credits: boolean } | null>(null);
  const [searchDone, setSearchDone] = useState<{ created: number; skipped: number } | null>(null);
  const leadsRequest = useRef(0);
  const campaignsRequest = useRef(0);

  // Cambiar de negocio descarta campañas, leads y avisos del anterior y cierra ?campaign= (era de otro negocio).
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setCampaigns(null);
    setSelectedId("");
    setLeadsState({ campaignId: "", leads: null, error: "" });
    setSearchError(null);
    setSearchDone(null);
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

  const loadLeads = useCallback(async (campaignId: string) => {
    const requestId = ++leadsRequest.current;
    setLeadsState({ campaignId, leads: null, error: "" });
    const result = await requestJson<{ leads: Lead[]; businessId?: string }>(`/api/sales-campaigns/${encodeURIComponent(campaignId)}/leads`);
    if (leadsRequest.current !== requestId || (result.ok && !isForActiveBusiness(businessId, result.data.businessId))) return;
    if (result.ok) setLeadsState({ campaignId, leads: (result.data.leads ?? []).map(toExploreLead), error: "" });
    else if (result.status === 401) router.replace("/");
    else setLeadsState({ campaignId, leads: null, error: errorMessage(result.error, result.status, t("errLeads")) });
  }, [businessId, errorMessage, router, t]);

  useEffect(() => {
    if (!selectedId) return;
    const timer = window.setTimeout(() => { void loadLeads(selectedId); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLeads, selectedId]);

  function selectCampaign(id: string) {
    if (id === selectedId) return;
    setSelectedId(id);
    setSearchError(null);
    setSearchDone(null);
  }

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

  async function searchMore(campaign: SalesCampaign) {
    setSearching(true);
    setSearchError(null);
    setSearchDone(null);
    const result = await requestJson<{ batchId: string; created: number; credits: number; skippedOwned?: number }>(
      `/api/sales-campaigns/${encodeURIComponent(campaign.id)}/search`,
      { method: "POST", body: JSON.stringify({}) },
    );
    setSearching(false);
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setSearchError({ message: errorMessage(result.error, result.status), credits: result.status === 402 || result.error === "insufficient_credits" });
    }
    const created = Number(result.data.created) || 0;
    if (typeof result.data.credits === "number") setSessionCredits(result.data.credits);
    setSearchDone({ created, skipped: Number(result.data.skippedOwned) || 0 });
    setCampaigns((current) => current?.map((item) => item.id === campaign.id
      ? { ...item, leadCount: item.leadCount + created, batchIds: result.data.batchId ? [...item.batchIds, result.data.batchId] : item.batchIds }
      : item) ?? current);
    if (created > 0) void loadLeads(campaign.id);
  }

  const selected = campaigns?.find((item) => item.id === selectedId) ?? null;
  const leads = leadsState.campaignId === selectedId ? leadsState.leads : null;
  const leadsError = leadsState.campaignId === selectedId ? leadsState.error : "";
  const business = businessId ? businesses.find((item) => item.id === businessId) ?? null : null;

  return (
    <section aria-labelledby="campaigns-title">
      <PageHeader id="campaigns-title" title={t("title")} intro={t("intro")} count={campaigns ? t("count", { count: campaigns.length }) : undefined}>
        {/* Informativo: las campañas siempre son las del negocio activo (se cambia desde el selector). */}
        {business ? <span className="inline-flex max-w-56 items-center rounded-full bg-(--ash-950) px-3 py-1 text-xs font-semibold text-(color:--paper)"><span className="truncate">{t("filteredBy", { name: business.name })}</span></span> : null}
      </PageHeader>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {!campaigns && !error ? <LoadingState label={t("loading")} /> : null}
      {campaigns && business ? <BusinessSummary business={business} campaigns={campaigns} /> : null}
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
        <>
          <CampaignsStep
            campaigns={campaigns}
            selectedId={selectedId}
            onSelect={selectCampaign}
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

          {selected ? (
            <section aria-labelledby="campaign-leads-title" className="mt-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 id="campaign-leads-title" className="text-lg font-semibold tracking-tight">{t("leadsTitle", { campaign: selected.name })}</h2>
                  {selected.keywords.length ? <p className="mt-0.5 text-xs text-(color:--muted)">{t("keywords", { keywords: selected.keywords.join(", ") })}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {/* null = sin contar (cuenta con muchas propuestas): se ofrece igual. */}
                  {selected.proposalCount !== 0 ? (
                    <Link href={`/propuestas?campaign=${encodeURIComponent(selected.id)}`} className={SECONDARY_BUTTON}>
                      {t("viewProposals")}<ArrowRight size={16} aria-hidden="true" />
                    </Link>
                  ) : null}
                  <button type="button" className={PRIMARY_BUTTON} disabled={searching} aria-busy={searching} onClick={() => void searchMore(selected)}>
                    {searching
                      ? <><Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("searching")}</>
                      : <><Search size={16} aria-hidden="true" />{t("searchMore")}</>}
                  </button>
                </div>
              </div>
              {searchError ? (
                <ErrorBanner message={searchError.message}>
                  {searchError.credits ? <Link href="/pricing" className="rounded-md px-2 py-1 font-semibold underline underline-offset-2">{t("buyCredits")}</Link> : null}
                </ErrorBanner>
              ) : null}
              {searchDone !== null ? (
                <div role="status" className="mb-4 rounded-xl border border-(color:--lime-dark) bg-(--ash-50) px-4 py-3 text-sm">
                  <p className="flex items-center gap-2 font-medium">
                    <CircleCheck size={17} aria-hidden="true" className="shrink-0 text-(color:--lime-dark)" />{t("searchDone", { count: searchDone.created })}
                  </p>
                  {searchDone.skipped > 0 ? (
                    <p className="mt-1 flex items-start gap-2 text-(color:--muted)">
                      <CopyX size={16} aria-hidden="true" className="mt-0.5 shrink-0" />{t("searchSkippedOwned", { count: searchDone.skipped })}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {leadsError ? <ErrorBanner message={leadsError} onRetry={() => void loadLeads(selected.id)} /> : null}
              {!leads && !leadsError ? <LoadingState label={t("loadingLeads")} /> : null}
              {/* El contrato acota a 500 leads: la lista simple de LeadsStep entra sin paginar. */}
              {leads ? <LeadsStep leads={leads} campaign={selected} loading={false} /> : null}
            </section>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
