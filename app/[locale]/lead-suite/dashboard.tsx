"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { CalendarClock, CircleAlert, MessageSquareText, RefreshCw, Send, TrendingUp, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { BrandMark } from "@/app/brand-logo";
import { ErrorReportButton } from "@/app/feedback-dialog";
import { useActiveBusinessId } from "@/app/active-business";
import { invalidateLeadSuite, prefetch, useSwr } from "@/lib/client/use-swr";
import { CONTACTED_LEADS_LIMIT, type ContactedLead, type LeadContact, type LeadMatch } from "@/lib/lead-suite";
import { CardPager, CONTACTED_PAGE_SIZE, PENDING_PAGE_SIZE, REPLIES_PAGE_SIZE, usePagedItems } from "./card-pager";
import { AutoUpdateToggle } from "./auto-update-toggle";
import { FollowupsPanel } from "./followups-panel";
import { channelIcons, ContactForm, ContactList, type ContactFormTarget } from "./contact-form";
import { LeadSuiteLeads } from "./leads-list";
import { LeadSuiteMetricsTab } from "./metrics-tab";
import { ReplyThreadDialog } from "./reply-thread";
import { dashboardQuery, insightsQuery, reportQuery } from "./lead-suite-queries";
import { LeadSuiteWeeklyTab } from "./weekly-report-tab";

const rangeOptions = [7, 30, 90] as const;
// Tras la primera carga, las pestañas vecinas se precargan en segundo plano (Reporte semanal y Resumen).
const PREFETCH_DELAY_MS = 400;

// Pestañas: la activa vive en `?tab=` para refrescar o compartir sin perder la vista.
// "metrics" se muestra como "Resumen" y va primero; "summary" se muestra como "Contactados".
const TABS = ["metrics", "summary", "leads", "report"] as const;
type Tab = (typeof TABS)[number];
const TAB_EVENT = "ls-tab-change";
const parseTab = (value: string | null): Tab => (TABS as readonly string[]).includes(value ?? "") ? value as Tab : "summary";
const readTab = () => parseTab(new URLSearchParams(window.location.search).get("tab"));
const serverTab = (): Tab => "summary";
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
  if (tab === "summary") url.searchParams.delete("tab");
  else url.searchParams.set("tab", tab);
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new Event(TAB_EVENT));
}

function Kpi({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="ls-kpi">
      <Icon size={16} aria-hidden className="ls-kpi-icon" />
      <span className="ls-kpi-label">{label}</span>
      <strong className="ls-kpi-value">{value}</strong>
    </div>
  );
}

// Tarjetas de "Contactados": paginadas (PENDING_PAGE_SIZE / REPLIES_PAGE_SIZE) para no pasar de ~730px.
function PendingCard({ leads, formatDateTime }: { leads: LeadMatch[]; formatDateTime: (value: string) => string }) {
  const t = useTranslations("leadSuite");
  const { page, total, setPage, pageItems } = usePagedItems(leads, PENDING_PAGE_SIZE);
  return (
    <section className="ls-card flex flex-col" aria-label={t("pending")} data-testid="ls-pending-card">
      <h2 className="ls-card-title">{t("pending")}</h2>
      {leads.length ? (
        <ul className="ls-list mb-3">
          {pageItems.map((lead) => (
            <li key={lead.id}>
              <div className="ls-list-head"><strong>{lead.name}</strong>{lead.category && <span className="ls-chip">{lead.category}</span>}</div>
              {lead.lastContactedAt && <span className="ls-muted">{t("lastContact", { date: formatDateTime(lead.lastContactedAt) })}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="ls-muted">{t("pendingEmpty")}</p>}
      <CardPager section={t("pending")} page={page} total={total} onPage={setPage} />
    </section>
  );
}

/** Leads contactados en el rango elegido (más reciente primero): canal y fecha del último contacto, y estado actual. */
function ContactedCard({ leads, total, formatDateTime }: { leads: ContactedLead[]; total: number; formatDateTime: (value: string) => string }) {
  const t = useTranslations("leadSuite");
  const { page, total: pages, setPage, pageItems } = usePagedItems(leads, CONTACTED_PAGE_SIZE);
  return (
    <section className="ls-card flex flex-col" aria-label={t("contacted")} data-testid="ls-contacted-card">
      <h2 className="ls-card-title">{t("contacted")}</h2>
      {leads.length ? (
        <ul className="ls-list mb-3">
          {pageItems.map((lead) => {
            const Icon = channelIcons[lead.channel];
            return (
              <li key={lead.leadId}>
                <div className="ls-list-head">
                  <strong>{lead.name}</strong>
                  <span className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                    {lead.category && <span className="ls-chip">{lead.category}</span>}
                    <span className="ls-chip" data-status={lead.status}>{t(`statuses.${lead.status}`)}</span>
                  </span>
                </div>
                <span className="ls-muted inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="inline-flex items-center gap-1"><Icon size={13} aria-hidden />{t(`channels.${lead.channel}`)}</span>
                  <span>{formatDateTime(lead.contactedAt)}</span>
                  <span>{t("contactedCount", { count: lead.contactsInRange })}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="ls-muted">{t("contactedEmpty")}</p>}
      {leads.length >= CONTACTED_LEADS_LIMIT && total > leads.length && <p className="ls-muted mb-3">{t("contactedMore", { shown: leads.length, total })}</p>}
      <CardPager section={t("contacted")} page={page} total={pages} onPage={setPage} />
    </section>
  );
}

/** Solo respuestas que cuentan: el servidor ya aplicó la regla de 2 minutos (lib/lead-suite.ts). */
function RecentRepliesCard({ replies, onEdit, onDeleted, onOpen }: { replies: LeadContact[]; onEdit: (contact: LeadContact) => void; onDeleted: () => void; onOpen: (contact: LeadContact) => void }) {
  const t = useTranslations("leadSuite");
  const { page, total, setPage, pageItems } = usePagedItems(replies, REPLIES_PAGE_SIZE);
  return (
    <section className="ls-card flex flex-col" aria-label={t("recent")} data-testid="ls-recent-replies">
      <h2 className="ls-card-title">{t("recent")}</h2>
      {replies.length ? (
        <div className="mb-3"><ContactList contacts={pageItems} showLead compact onEdit={onEdit} onDeleted={onDeleted} onOpen={onOpen} /></div>
      ) : <p className="ls-muted">{t("recentEmpty")}</p>}
      <CardPager section={t("recent")} page={page} total={total} onPage={setPage} />
    </section>
  );
}

export function LeadSuiteDashboard() {
  const t = useTranslations("leadSuite");
  const format = useFormatter();
  const locale = useLocale();
  const [days, setDays] = useState<(typeof rangeOptions)[number]>(30);
  const [reloadKey, setReloadKey] = useState(0);
  // Refrescar o cualquier mutación: todo lo cacheado queda viejo y lo que está a la vista se vuelve a pedir ya.
  const load = useCallback(() => { invalidateLeadSuite(); setReloadKey((key) => key + 1); }, []);
  const tab = useSyncExternalStore(subscribeTab, readTab, serverTab);
  const [editingContact, setEditingContact] = useState<ContactFormTarget>(null);
  const [lastSaved, setLastSaved] = useState<LeadContact | null>(null);
  const [openReply, setOpenReply] = useState<LeadContact | null>(null);
  // Cambiar de negocio descarta todo lo del anterior (datos, formulario abierto) y vuelve a cargar: nunca se ve el negocio viejo.
  const businessId = useActiveBusinessId();
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setEditingContact(null);
    setLastSaved(null);
    setOpenReply(null);
  }
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  // En móvil la barra de pestañas scrollea: mantiene la activa a la vista (también al entrar con ?tab=).
  useEffect(() => {
    tabRefs.current[tab]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);

  // Una sola carga de dashboard compartida por todas las pestañas, cacheada por negocio y rango (lib/client/use-swr.ts):
  // al volver a un rango o pestaña se ve al instante y se revalida en segundo plano; nunca se muestra otro negocio.
  const dashboard = useSwr(dashboardQuery(days, t("error")), { reloadKey });
  const data = dashboard.data ?? null;
  const hasData = data !== null;
  useEffect(() => {
    if (!hasData) return;
    const timer = window.setTimeout(() => {
      prefetch(reportQuery(t("error")), businessId);
      prefetch(insightsQuery(days, locale, t("error")), businessId);
    }, PREFETCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [hasData, businessId, days, locale, t]);

  const formatDateTime = (value: string) => format.dateTime(new Date(value), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  // Patrón tablist: ←/→ e Inicio/Fin mueven el foco y activan la pestaña (solo entre las visibles).
  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const visible = TABS.filter((item) => tabRefs.current[item]?.offsetParent !== null);
    const index = Math.max(0, visible.indexOf(tab));
    let next: Tab | undefined;
    if (event.key === "ArrowRight") next = visible[(index + 1) % visible.length];
    else if (event.key === "ArrowLeft") next = visible[(index - 1 + visible.length) % visible.length];
    else if (event.key === "Home") next = visible[0];
    else if (event.key === "End") next = visible[visible.length - 1];
    if (!next) return;
    event.preventDefault();
    writeTab(next);
    tabRefs.current[next]?.focus();
  }

  const hasActivity = Boolean(data && (data.metrics.totalContactedLeads > 0 || data.recentContacts.length > 0));

  // Carga, error y vacío compartidos por las pestañas que dependen del dashboard.
  let dataState: ReactNode = null;
  if (dashboard.loading) {
    dataState = <p role="status" className="ls-state"><BrandMark className="brand-mark-loading" />{t("loading")}</p>;
  } else if (dashboard.error) {
    const unauthorized = dashboard.error.status === 401;
    dataState = (
      <div role="alert" className="ls-state ls-state-error">
        <CircleAlert size={18} aria-hidden />
        <span>{unauthorized ? t("signIn") : dashboard.error.message}</span>
        {!unauthorized && <button type="button" className="auth-secondary-button ls-button" onClick={load}>{t("retry")}</button>}
        {!unauthorized && <ErrorReportButton message={dashboard.error.message} action="load_lead_suite_dashboard" />}
      </div>
    );
  } else if (!hasActivity) {
    dataState = (
      <div className="ls-empty">
        <MessageSquareText size={22} aria-hidden />
        <h2>{t("emptyTitle")}</h2>
        <p>{t("emptyBody")}</p>
        <button type="button" className="auth-secondary-button ls-button ls-empty-action" onClick={() => writeTab("leads")}>{t("goToLeads")}</button>
      </div>
    );
  }

  let summary: ReactNode = dataState;
  if (data && hasActivity) {
    const { metrics, recentContacts } = data;
    const contactedLeads = data.contactedLeads ?? [];
    summary = (
      <>
        <div className="ls-kpis">
          <Kpi icon={Users} label={t("kpiContactedLeads")} value={format.number(metrics.totalContactedLeads)} />
          <Kpi icon={Send} label={t("kpiContactsInRange")} value={format.number(metrics.contactsInRange)} />
          <Kpi icon={TrendingUp} label={t("kpiReplyRate")} value={format.number(metrics.replyRate, { style: "percent", maximumFractionDigits: 0 })} />
          <Kpi icon={CalendarClock} label={t("kpiPending")} value={format.number(metrics.pendingFollowUps.length)} />
        </div>
        <ContactedCard leads={contactedLeads} total={metrics.leadsContactedInRange} formatDateTime={formatDateTime} />
        <div className="ls-grid">
          <PendingCard leads={metrics.pendingFollowUps} formatDateTime={formatDateTime} />
          <RecentRepliesCard
            replies={recentContacts.map((item) => (lastSaved && item.id === lastSaved.id ? lastSaved : item))}
            onEdit={(item) => setEditingContact({ lead: { id: item.leadId, name: item.leadName }, contact: item })}
            onDeleted={load}
            onOpen={setOpenReply}
          />
        </div>
      </>
    );
  }

  const showRange = tab === "summary" || tab === "metrics";

  return (
    <div className="ls-shell">
      <main className="ls-main">
        <header className="ls-header">
          <h1 className="sr-only">{t("title")}</h1>
          <div className="ls-controls ml-auto">
            {showRange && (
              <div role="radiogroup" aria-label={t("range")} className="filter-segments">
                {rangeOptions.map((option) => (
                  <label key={option} className={`filter-segment${days === option ? " is-selected" : ""}`}>
                    <input type="radio" name="ls-range" value={option} checked={days === option} onChange={() => setDays(option)} />
                    <span>{t("rangeDays", { days: option })}</span>
                  </label>
                ))}
              </div>
            )}
            <button type="button" className="auth-secondary-button ls-icon-button" onClick={load} aria-label={t("refresh")} title={t("refresh")}><RefreshCw size={15} aria-hidden /></button>
          </div>
        </header>

        <div role="tablist" aria-label={t("tabsLabel")} className="filter-segments ls-tabs" onKeyDown={onTabKey}>
          {TABS.map((item) => (
            <button
              key={item}
              ref={(node) => { tabRefs.current[item] = node; }}
              type="button"
              role="tab"
              id={`ls-tab-${item}`}
              aria-selected={tab === item}
              aria-controls={`ls-panel-${item}`}
              tabIndex={tab === item ? 0 : -1}
              className={`ls-tab${tab === item ? " is-selected" : ""}`}
              onClick={() => writeTab(item)}
            >
              {t(`tabs.${item}`)}
            </button>
          ))}
        </div>

        <div className="ls-panels">
          <section role="tabpanel" id="ls-panel-summary" aria-labelledby="ls-tab-summary" className="ls-panel" hidden={tab !== "summary"}><AutoUpdateToggle /><FollowupsPanel /><div aria-live="polite" className="flex min-w-0 flex-col gap-5">{summary}</div></section>
          <section role="tabpanel" id="ls-panel-leads" aria-labelledby="ls-tab-leads" className="ls-panel" hidden={tab !== "leads"}>
            <LeadSuiteLeads refreshKey={reloadKey} onSaved={load} />
          </section>
          <section role="tabpanel" id="ls-panel-metrics" aria-labelledby="ls-tab-metrics" className="ls-panel" hidden={tab !== "metrics"}>
            <LeadSuiteMetricsTab days={days} reloadKey={reloadKey} active={tab === "metrics"} />
          </section>
          <section role="tabpanel" id="ls-panel-report" aria-labelledby="ls-tab-report" className="ls-panel" hidden={tab !== "report"}>
            <LeadSuiteWeeklyTab active={tab === "report"} reloadKey={reloadKey} onGoToLeads={() => writeTab("leads")} />
          </section>
        </div>
      </main>
      <ReplyThreadDialog target={openReply} onClose={() => setOpenReply(null)} />
      <ContactForm target={editingContact} onClose={() => setEditingContact(null)} onSaved={({ contact }) => { setLastSaved(contact); setEditingContact(null); load(); }} />
    </div>
  );
}
