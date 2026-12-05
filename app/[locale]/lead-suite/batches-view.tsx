"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ChevronLeft, Download, History as HistoryIcon, LoaderCircle, Search } from "lucide-react";
import type { Lead, LeadBatch, LeadColumnKey, LeadColumnLabeler, SocialNetwork } from "@/lib/types";
import { getLeadColumnValue, getLeadColumns } from "@/lib/types";
import { Link } from "@/i18n/navigation";
import { ErrorReportButton } from "@/app/feedback-dialog";
import WhatsAppContact from "@/app/whatsapp-contact";
import { painView } from "@/lib/analysis-format";
import { refreshSession, setSessionCredits } from "@/lib/client/session";
import { isForActiveBusiness, useActiveBusinessId } from "@/app/active-business";

// Vista de "Mis leads" y lote abierto viven en la URL: ?tab=leads&view=lotes&batch=<id> o &view=archivados. Sin `view` = Todos.
export type LeadsView = "all" | "lotes" | "archived";
const VIEW_EVENT = "ls-leads-view-change";
const readParams = () => new URLSearchParams(window.location.search);
const readView = (): LeadsView => {
  const view = readParams().get("view");
  return view === "lotes" ? "lotes" : view === "archivados" ? "archived" : "all";
};
const readBatch = () => readParams().get("batch") ?? "";
const serverView = (): LeadsView => "all";
const serverBatch = () => "";
function subscribeView(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(VIEW_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(VIEW_EVENT, onChange);
  };
}
/** pushState: atrás del navegador vuelve a la vista o lote anterior. Todos y Archivados borran `batch`. */
export function writeLeadsView(view: LeadsView, batch = "", replace = false) {
  const url = new URL(window.location.href);
  if (view === "lotes") url.searchParams.set("view", "lotes");
  else if (view === "archived") url.searchParams.set("view", "archivados");
  else url.searchParams.delete("view");
  if (view === "lotes" && batch) url.searchParams.set("batch", batch);
  else url.searchParams.delete("batch");
  if (url.href === window.location.href) return;
  if (replace) window.history.replaceState(window.history.state, "", url);
  else window.history.pushState(null, "", url);
  window.dispatchEvent(new Event(VIEW_EVENT));
}
export const useLeadsView = () => useSyncExternalStore(subscribeView, readView, serverView);
const useBatchParam = () => useSyncExternalStore(subscribeView, readBatch, serverBatch);

type AnalysisColumn = "pain_points" | "enrichment";
type BatchesState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; batches: LeadBatch[] };
type LeadsState = { batchId: string; leads?: Lead[]; error?: string };

const exportLinkClass = "auth-secondary-button ls-button min-h-10! px-3! text-[13px]!";

// Etiquetas de columnas: una sola fuente de verdad, el namespace "Search" (también lo usa /buscar).
function useColumnLabel(): LeadColumnLabeler {
  const s = useTranslations("Search");
  return useCallback((key, fallback) => {
    const numbered = /^(review|rating)_([1-5])$/.exec(key);
    if (numbered) return s(`columns.${numbered[1]}`, { number: Number(numbered[2]) });
    return s.has(`columns.${key}`) ? s(`columns.${key}`) : fallback;
  }, [s]);
}

function useDisplayDate() {
  const t = useTranslations("History");
  const format = useFormatter();
  return (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? t("unknownDate") : format.dateTime(date, { dateStyle: "medium" });
  };
}

function KindTag({ kind }: { kind?: LeadBatch["kind"] }) {
  const s = useTranslations("Search");
  const person = kind === "person";
  return (
    <span className={`inline-flex min-h-5 w-fit items-center whitespace-nowrap rounded-full px-2 text-[11px] font-[650] ${person ? "bg-(--ash-800) text-(color:--paper)" : "bg-(--ash-150) text-(color:--ash-700)"}`}>
      {s(person ? "batchKindPeople" : "batchKindBusiness")}
    </span>
  );
}

// Hoja de cálculo del lote: columnas por getLeadColumns/getLeadColumnValue, WhatsApp junto al teléfono y análisis bajo demanda.
function LeadSpreadsheet({ full, leads, onEnrich, enrichingKey }: { full: boolean; leads: Lead[]; onEnrich: (lead: Lead, action: AnalysisColumn) => void; enrichingKey: string }) {
  const t = useTranslations("History");
  const s = useTranslations("Search");
  const format = useFormatter();
  const columnLabel = useColumnLabel();
  const reviewDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : format.dateTime(date, { dateStyle: "medium" });
  };
  const allColumns = getLeadColumns(leads, [], true, columnLabel).filter((column) => column.key !== "address");
  // Vista simple: mismas columnas esenciales que /buscar (+ WhatsApp junto al teléfono). Completa: todas.
  const columns: { key: LeadColumnKey | "whatsapp"; label: string }[] = full ? allColumns : (["name", "phone", "whatsapp", "email", "average_rating", "pain_points"] as const).map((key) =>
    key === "whatsapp"
      ? { key, label: s("columns.whatsapp") }
      : allColumns.find((column) => column.key === key) ?? { key, label: columnLabel(key, key) });
  return (
    <div
      className="table-frame max-h-[min(68vh,850px)] rounded-lg [&_th:first-child]:sticky [&_th:first-child]:left-0 [&_th:first-child]:z-[4] [&_th:first-child]:min-w-[104px]! [&_td:first-child]:sticky [&_td:first-child]:left-0 [&_td:first-child]:z-[2] [&_td:first-child]:min-w-[104px]! [&_td:first-child]:bg-(--surface) md:[&_th:first-child]:min-w-[205px]! md:[&_td:first-child]:min-w-[205px]! [&_tbody_tr:hover_td:first-child]:bg-(--ash-50)"
      tabIndex={0}
      aria-label={t("sheetBatchLabel")}
    >
      <table className={full ? "min-w-[1720px]!" : "min-w-[1080px]! table-auto [&_td]:h-auto! [&_td]:min-w-[110px]! [&_td]:max-w-[300px]! [&_td]:py-2.5! [&_td]:whitespace-normal! [&_td]:[overflow-wrap:break-word] [&_th]:whitespace-normal! [&_td:has(.pain-tags)]:min-w-[240px]! [&_.pain-tags]:max-h-[104px] [&_.pain-tags]:overflow-hidden"}>
        <thead><tr>
          {columns.map((column) => <th key={column.key} scope="col">{column.label}</th>)}
        </tr></thead>
        <tbody>
          {leads.map((lead) => (
            <tr key={lead.id}>
              {columns.map((column) => {
                if (column.key === "whatsapp") return <td key={column.key} title={lead.phone}><WhatsAppContact phone={lead.phone} /></td>;
                const value = getLeadColumnValue(lead, column.key);
                const reviewMatch = /^review_([1-5])$/.exec(column.key);
                if (reviewMatch) {
                  const review = lead.source_reviews?.[Number(reviewMatch[1]) - 1];
                  return <td className="lead-review-cell" key={column.key} title={review?.text || ""}>
                    {review && <>
                      <span className="lead-review-meta">{[review.rating === null ? "" : `${review.rating}/5`, review.published_at ? reviewDate(review.published_at) : ""].filter(Boolean).join(" · ")}</span>
                      <span className="lead-review-copy">{review.text}</span>
                      {review.owner_response && <span className="lead-review-response">{t("ownerResponse")} {review.owner_response}</span>}
                    </>}
                  </td>;
                }
                const socialNetworkMatch = /^social_(facebook|instagram|youtube|linkedin)$/.exec(column.key);
                if (socialNetworkMatch) {
                  const network = socialNetworkMatch[1] as SocialNetwork;
                  const networkWasSelected = lead.enrichment_detail?.social_networks?.includes(network);
                  return <td key={column.key} title={value}>{value
                    ? <a className="table-link" href={value} target="_blank" rel="noreferrer">{t("openProfile")}</a>
                    : networkWasSelected ? <span className="analysis-cell-empty is-no-data">{t("noData")}</span> : ""}</td>;
                }
                if ((column.key === "maps_url" || column.key === "website") && value) {
                  return <td key={column.key} title={value}><a className="table-link" href={value} target="_blank" rel="noreferrer">{column.key === "maps_url" ? t("openMaps") : value}</a></td>;
                }
                if (column.key === "pain_points") {
                  const pain = painView(lead.pain_points_detail, lead.pain_points);
                  if (pain.hasContent) {
                    return <td key={column.key} className="analysis-cell" title={[pain.tags.join(" · "), pain.report].filter(Boolean).join("\n")}>
                      <span className="has-pain-tags">
                        {pain.tags.length > 0
                          ? <span className="pain-tags">{pain.tags.map((tag) => <span className="pain-tag" key={tag}>{tag}</span>)}</span>
                          : <span className="pain-report-line">{pain.report}</span>}
                        {full && pain.tags.length > 0 && pain.report && <span className="pain-report">{pain.report}</span>}
                      </span>
                    </td>;
                  }
                }
                if ((column.key === "pain_points" || column.key === "enrichment") && !value) {
                  const detail = column.key === "pain_points" ? lead.pain_points_detail : lead.enrichment_detail;
                  const noData = Boolean(detail?.status || (column.key === "enrichment" && lead.enrichment?.trim()));
                  if (noData) return <td key={column.key}><span className="analysis-cell-empty is-no-data">{t("noData")}</span></td>;
                  const action: AnalysisColumn = column.key;
                  const busy = enrichingKey === `${lead.id}:${action}`;
                  return <td key={column.key}><button className="analysis-cell-trigger" type="button" aria-label={t("analyzeAria", { column: column.label, lead: lead.name })} disabled={Boolean(enrichingKey)} onClick={() => onEnrich(lead, action)}>{busy ? t("analyze") : t("notAnalyzed")}</button></td>;
                }
                if (column.key === "email" && !value) {
                  const attempted = Boolean(lead.enrichment_detail?.status || lead.enrichment?.trim());
                  if (attempted) return <td key={column.key}><span className="analysis-cell-empty is-no-data">{t("noData")}</span></td>;
                  const busy = enrichingKey === `${lead.id}:enrichment`;
                  return <td key={column.key}><button className="analysis-cell-trigger is-enrich" type="button" aria-label={t("enrichEmailAria", { lead: lead.name })} disabled={Boolean(enrichingKey)} onClick={() => onEnrich(lead, "enrichment")}>{busy ? t("enriching") : t("enrichEmail")}</button></td>;
                }
                const ratingColumn = /^rating_[1-5]$/.test(column.key);
                return <td key={column.key} className={ratingColumn ? "rating-breakdown-cell" : undefined} title={value}>{value}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const zoneOf = (batch: LeadBatch) => [batch.district, batch.province, batch.country].filter(Boolean).join(", ");
const topicOf = (batch: LeadBatch) => batch.keywords?.length ? batch.keywords.join(", ") : batch.query || "";

/** Lotes del usuario (antes en /historial). Al abrir uno se ven sus leads en hoja de cálculo y se exporta por batchId. */
export function LeadSuiteBatches() {
  const t = useTranslations("History");
  const ls = useTranslations("leadSuite");
  const s = useTranslations("Search");
  const displayDate = useDisplayDate();
  const batchParam = useBatchParam();
  const [batchesState, setBatchesState] = useState<BatchesState>({ status: "loading" });
  const [leadsState, setLeadsState] = useState<LeadsState | null>(null);
  const [enrichingKey, setEnrichingKey] = useState("");
  const [actionError, setActionError] = useState("");
  const [showFullData, setShowFullData] = useState(false);
  const focusHeading = useRef(false);

  // Cambiar de negocio descarta los lotes del anterior (lista, lote abierto, errores) y cierra ?batch= (el lote era del otro negocio).
  const businessId = useActiveBusinessId();
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setBatchesState({ status: "loading" });
    setLeadsState(null);
    setActionError("");
    setEnrichingKey("");
  }
  const previousBusiness = useRef(businessId);
  useEffect(() => {
    const previous = previousBusiness.current;
    previousBusiness.current = businessId;
    // "" -> id es solo el negocio que termina de resolverse al cargar: no cierra un ?batch= abierto por enlace.
    if (previous && previous !== businessId && readBatch()) writeLeadsView("lotes", "", true);
  }, [businessId]);

  // Todos los lotes (paginas de 100, hasta 4 en paralelo), del más reciente al más antiguo.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const firstResponse = await fetch("/api/batches?kind=all&page=1&perPage=100", { cache: "no-store" });
        const firstPage = await firstResponse.json().catch(() => null) as { batches?: LeadBatch[]; totalPages?: number; error?: string; businessId?: string } | null;
        if (!active || !isForActiveBusiness(businessId, firstPage?.businessId)) return;
        if (!firstResponse.ok || !firstPage?.batches) throw new Error(firstPage?.error || t("errLoadHistory"));
        const allBatches = [...firstPage.batches];
        const totalPages = Number(firstPage.totalPages) || 1;
        for (let startPage = 2; startPage <= totalPages; startPage += 4) {
          const pageNumbers = Array.from({ length: Math.min(4, totalPages - startPage + 1) }, (_, index) => startPage + index);
          const pages = await Promise.all(pageNumbers.map(async (page) => {
            const response = await fetch(`/api/batches?kind=all&page=${page}&perPage=100`, { cache: "no-store" });
            const payload = await response.json().catch(() => null) as { batches?: LeadBatch[]; error?: string } | null;
            if (!response.ok || !payload?.batches) throw new Error(payload?.error || t("errLoadBatches"));
            return payload.batches;
          }));
          allBatches.push(...pages.flat());
        }
        if (active) setBatchesState({ status: "ready", batches: allBatches });
      } catch (cause) {
        if (active) setBatchesState({ status: "error", message: cause instanceof Error ? cause.message : t("errLoadHistory") });
      }
    })();
    return () => { active = false; };
  }, [t, businessId]);

  const batches = useMemo(() => (batchesState.status === "ready" ? batchesState.batches : []), [batchesState]);
  // ?batch=<id> solo abre lotes propios: los que están en la lista del usuario.
  const activeIndex = batchParam ? batches.findIndex((batch) => batch.id === batchParam) : -1;
  const activeBatch = activeIndex < 0 ? null : batches[activeIndex];
  const activeLotNumber = activeBatch ? batches.length - activeIndex : 0;
  const activeBatchId = activeBatch?.id ?? "";

  useEffect(() => {
    if (!activeBatchId) return;
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`/api/leads?batchId=${encodeURIComponent(activeBatchId)}`, { cache: "no-store", signal: controller.signal });
        const payload = await response.json().catch(() => null) as { leads?: Lead[]; error?: string; businessId?: string } | null;
        if (controller.signal.aborted || !isForActiveBusiness(businessId, payload?.businessId)) return;
        setLeadsState(response.ok && payload?.leads
          ? { batchId: activeBatchId, leads: payload.leads }
          : { batchId: activeBatchId, error: payload?.error || t("errLoadBatchLeads") });
      } catch {
        if (!controller.signal.aborted) setLeadsState({ batchId: activeBatchId, error: t("errLoadLeads") });
      }
    })();
    return () => controller.abort();
  }, [activeBatchId, businessId, t]);

  const headingRef = useCallback((node: HTMLHeadingElement | null) => {
    if (node && focusHeading.current) {
      focusHeading.current = false;
      node.focus();
    }
  }, []);

  async function enrichLead(lead: Lead, action: AnalysisColumn) {
    setEnrichingKey(`${lead.id}:${action}`);
    setActionError("");
    try {
      const response = await fetch("/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId: lead.batch, leadId: lead.id, action }),
      });
      const payload = await response.json().catch(() => null) as { leads?: Lead[]; credits?: number; failedCount?: number; error?: string } | null;
      if (!response.ok || !payload) throw new Error(payload?.error || t("errEnrich"));
      if (typeof payload.credits === "number") setSessionCredits(payload.credits);
      else void refreshSession();
      const updated = new Map((payload.leads ?? []).map((item) => [item.id, item]));
      setLeadsState((current) => current?.leads ? { ...current, leads: current.leads.map((item) => updated.get(item.id) || item) } : current);
      if (payload.failedCount) setActionError(t("errAnalysisFailed"));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("errEnrich"));
    } finally {
      setEnrichingKey("");
    }
  }

  if (batchesState.status === "loading") {
    return <p role="status" className="ls-muted flex items-center gap-2"><LoaderCircle size={16} className="button-spinner-icon" aria-hidden />{t("loadingBatches")}</p>;
  }
  if (batchesState.status === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-[10px] border border-(--ash-400) p-4 text-(color:--ink) text-sm">
        <span>{batchesState.message}</span>
        <ErrorReportButton message={batchesState.message} action="load_lead_suite_batches" />
      </div>
    );
  }
  if (batches.length === 0) {
    return (
      <div className="grid justify-items-center gap-1.5 rounded-[10px] border border-(--line) bg-(--paper) px-5 py-8 text-center">
        <span className="mb-2 inline-grid size-11 place-items-center rounded-full bg-(--lime) text-(color:--ink) shadow-[inset_0_0_0_1px_var(--lime-dark)]" aria-hidden><HistoryIcon size={20} /></span>
        <h3 className="m-0 text-[17px] font-bold tracking-[-0.02em] text-(color:--ink)">{t("emptyTitle")}</h3>
        <p className="ls-muted mb-3!">{t("emptyText")}</p>
        <Link href="/" className="auth-secondary-button ls-button"><Search size={16} aria-hidden />{t("searchLeads")}</Link>
      </div>
    );
  }

  if (!activeBatch) {
    return (
      <div className="grid gap-2.5">
        <p className="ls-muted">{t("batchCount", { count: batches.length })}</p>
        <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2" aria-label={t("tabsLabel")}>
          {batches.map((batch, index) => {
            const topic = topicOf(batch);
            const zone = zoneOf(batch);
            return (
              <li key={batch.id} className="min-w-0">
                <button
                  type="button"
                  className="grid w-full min-w-0 cursor-pointer gap-1 rounded-lg border border-(--line) bg-(--paper) px-3 py-2.5 text-left text-(color:--ink) hover:border-(--ash-400) hover:bg-(--ash-50) focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950)"
                  onClick={() => { focusHeading.current = true; setActionError(""); writeLeadsView("lotes", batch.id); }}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-[13px] font-[650]">{t("tabTitle", { date: displayDate(batch.created_at), lot: batches.length - index })}</strong>
                    <KindTag kind={batch.kind} />
                  </span>
                  {topic && <span className="truncate text-[13px] text-(color:--ink)">{topic}</span>}
                  <span className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-xs text-(color:--muted)">
                    <span className="min-w-0 truncate">{zone}</span>
                    <span className="whitespace-nowrap">{t("tabLeads", { count: batch.result_count })}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  const loadingLeads = leadsState?.batchId !== activeBatch.id;
  const leads = !loadingLeads ? leadsState?.leads ?? [] : [];
  const leadsError = !loadingLeads ? leadsState?.error ?? "" : "";
  const error = leadsError || actionError;
  const exportQuery = `?batchId=${encodeURIComponent(activeBatch.id)}`;

  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="ls-batch-heading">
      <button type="button" className="auth-secondary-button ls-button min-h-9! w-fit! px-3! text-[13px]!" onClick={() => { setActionError(""); writeLeadsView("lotes"); }}>
        <ChevronLeft size={15} aria-hidden />{ls("backToBatches")}
      </button>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 id="ls-batch-heading" ref={headingRef} tabIndex={-1} className="m-0 flex flex-wrap items-center gap-2 text-[17px] font-[650] leading-tight text-(color:--ink) outline-none">
            {t("batchHeading", { lot: activeLotNumber, date: displayDate(activeBatch.created_at) })}
            <KindTag kind={activeBatch.kind} />
          </h3>
          <p className="ls-muted mt-1! text-xs!">{[zoneOf(activeBatch), topicOf(activeBatch)].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className={exportLinkClass} href={`/api/export/csv${exportQuery}`} download><Download size={15} aria-hidden />{ls("exportCsv")}</a>
          <a className={exportLinkClass} href={`/api/export/xlsx${exportQuery}`} download><Download size={15} aria-hidden />{ls("exportXlsx")}</a>
        </div>
      </header>

      <label className="full-data-toggle w-fit">
        <input type="checkbox" role="switch" checked={showFullData} onChange={(event) => setShowFullData(event.target.checked)} />
        <span className="full-data-track" aria-hidden="true" />
        <span>{s("showFullData")}</span>
      </label>

      {error && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-[10px] border border-(--ash-400) p-4 text-sm text-(color:--ink)"><span>{error}</span><ErrorReportButton message={error} action="load_lead_suite_batch_leads" /></div>}
      {loadingLeads && <p role="status" className="ls-muted flex items-center gap-2"><LoaderCircle size={16} className="button-spinner-icon" aria-hidden />{t("loadingBusinesses")}</p>}
      {!loadingLeads && !leadsError && leads.length === 0 && <p className="ls-muted">{t("noLeads")}</p>}
      {leads.length > 0 && (
        <>
          {showFullData && <p className="ls-muted text-[11px]!">{t("scrollHint")}</p>}
          <LeadSpreadsheet full={showFullData} leads={leads} onEnrich={(lead, action) => void enrichLead(lead, action)} enrichingKey={enrichingKey} />
          <div className="flex flex-wrap justify-between gap-2 text-[11px] text-(color:--muted)">
            <span>{t("footerBusinesses", { count: leads.length })}</span>
            <span>{t("footerBatch", { lot: activeLotNumber })}</span>
          </div>
        </>
      )}
    </section>
  );
}
