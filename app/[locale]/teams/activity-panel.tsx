"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, FilterX, History, MessageSquareText } from "lucide-react";
import { CARD, ErrorBanner, FOCUS, LoadingState, SECONDARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { FIELD, FIELD_LABEL, RoleChip, useFormatters, useTeamError } from "./team-ui";
import { ConversationDialog } from "./conversation-dialog";
import { ACTIVITY_ACTIONS, type ActivityItem, type ActivityPayload, type TeamMember, type TeamRole } from "./teams-types";

type Filters = { member: string; action: string; from: string; to: string };
const NO_FILTERS: Filters = { member: "", action: "", from: "", to: "" };
const TH = "px-3 py-2.5 text-left text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase";
const DETAIL_KEYS = ["name", "title", "query", "keyword", "keywords", "email", "to", "channel", "status", "label"];

/** Parámetros del contrato: member, action, from/to (ISO, día completo en hora local) y page. */
function buildQuery(filters: Filters, page: number) {
  const params = new URLSearchParams();
  if (filters.member) params.set("member", filters.member);
  if (filters.action) params.set("action", filters.action);
  if (filters.from) params.set("from", new Date(`${filters.from}T00:00:00`).toISOString());
  if (filters.to) params.set("to", new Date(`${filters.to}T23:59:59.999`).toISOString());
  if (page > 1) params.set("page", String(page));
  return params.toString();
}

/** Primer dato legible del meta (nombre, búsqueda, canal…); el servidor no fija su forma. */
function detailOf(item: ActivityItem) {
  const meta = item.meta ?? {};
  for (const key of DETAIL_KEYS) {
    const value = meta[key];
    if (typeof value === "string" && value) return value;
    if (Array.isArray(value) && value.length && value.every((entry) => typeof entry === "string")) return value.join(", ");
    if (typeof value === "number") return String(value);
  }
  return "";
}

function SummaryTable({ summary }: { summary: ActivityPayload["summary"]["byMember"] }) {
  const t = useTranslations("Teams.activity.summary");
  const format = useFormatters();
  if (summary.length === 0) return <p className="text-sm text-(color:--muted)">{t("empty")}</p>;
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[40rem] border-collapse text-sm">
        <caption className="sr-only">{t("title")}</caption>
        <thead>
          <tr className="border-b border-(color:--line)">
            <th scope="col" className={TH}>{t("member")}</th>
            <th scope="col" className={`${TH} text-right`}>{t("credits")}</th>
            <th scope="col" className={`${TH} text-right`}>{t("searches")}</th>
            <th scope="col" className={`${TH} text-right`}>{t("leads")}</th>
            <th scope="col" className={`${TH} text-right`}>{t("messages")}</th>
            <th scope="col" className={TH}>{t("lastActive")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-(color:--line)">
          {summary.map((row) => (
            <tr key={row.userId}>
              <th scope="row" className="px-3 py-3 text-left font-normal">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0"><span className="block truncate font-semibold">{row.name || row.email}</span><span className="block truncate text-xs text-(color:--muted)">{row.email}</span></span>
                  <RoleChip role={row.role} />
                </span>
              </th>
              <td className="px-3 py-3 text-right font-semibold tabular-nums">{format.number(row.credits)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{format.number(row.searches)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{format.number(row.leads)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{format.number(row.messages)}</td>
              <td className="px-3 py-3 text-(color:--muted)">{row.lastActiveAt ? format.dateTime(row.lastActiveAt) : t("never")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mensaje a Leadtita con conversación guardada. El admin no lee la del dueño (el servidor lo rechaza igual). */
const canOpenConversation = (item: ActivityItem, viewerRole?: TeamRole) => item.action === "leadtita_message" && item.targetType === "conversation" && Boolean(item.targetId) && (item.actor.role !== "owner" || viewerRole !== "admin");

export function ActivityPanel({ members, viewerRole }: { members: TeamMember[]; viewerRole?: TeamRole }) {
  const t = useTranslations("Teams.activity");
  const actions = useTranslations("Teams.activity.actions");
  const errorMessage = useTeamError();
  const format = useFormatters();
  const uid = useId();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [viewing, setViewing] = useState<ActivityItem | null>(null);
  const query = buildQuery(filters, page);
  const key = `${query}|${reload}`;
  const [result, setResult] = useState<{ key: string; data?: ActivityPayload; error?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void requestJson<ActivityPayload>(`/api/teams/activity${query ? `?${query}` : ""}`, { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      setResult(response.ok ? { key, data: response.data } : { key, error: errorMessage(response.error, response.status) });
    });
    return () => controller.abort();
  }, [key, query, errorMessage]);

  const loading = result?.key !== key;
  const data = result?.data;
  const items = data?.items ?? [];
  const totalPages = Math.max(1, data?.totalPages ?? 1);
  const filtered = Boolean(filters.member || filters.action || filters.from || filters.to);
  const exportQuery = (fileFormat: "" | "xlsx") => {
    const params = new URLSearchParams(query.replace(/(^|&)page=\d+/, ""));
    if (fileFormat) params.set("format", fileFormat);
    const text = params.toString();
    return text ? `?${text}` : "";
  };
  const labelOf = (action: string) => ((ACTIVITY_ACTIONS as readonly string[]).includes(action) ? actions(action) : actions("other"));
  const change = (patch: Partial<Filters>) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <section aria-labelledby="team-activity-summary" className={CARD}>
        <h2 id="team-activity-summary" className="mb-1 text-lg font-bold tracking-tight">{t("summary.title")}</h2>
        <p className="mb-4 max-w-2xl text-sm text-(color:--muted)">{t("intro")}</p>
        {loading && !data ? <LoadingState label={t("loading")} /> : data ? <SummaryTable summary={data.summary?.byMember ?? []} /> : null}
      </section>

      <section aria-labelledby="team-activity-log" className={CARD}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="team-activity-log" className="text-lg font-bold tracking-tight">{t("title")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <a href={`/api/teams/activity/export${exportQuery("")}`} download className={SECONDARY_BUTTON}>
              <Download size={16} aria-hidden="true" />{t("filters.export")}
            </a>
            <a href={`/api/teams/activity/export${exportQuery("xlsx")}`} download className={SECONDARY_BUTTON}>
              <FileSpreadsheet size={16} aria-hidden="true" />{t("filters.exportXlsx")}
            </a>
          </div>
        </div>

        <form role="search" aria-label={t("filters.label")} className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end" onSubmit={(event) => event.preventDefault()}>
          <div>
            <label htmlFor={`${uid}-member`} className={FIELD_LABEL}>{t("filters.member")}</label>
            <select id={`${uid}-member`} className={`${FIELD} mt-1.5`} value={filters.member} onChange={(event) => change({ member: event.target.value })}>
              <option value="">{t("filters.allMembers")}</option>
              {members.map((member) => <option key={member.userId} value={member.userId}>{member.name || member.email}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-action`} className={FIELD_LABEL}>{t("filters.action")}</label>
            <select id={`${uid}-action`} className={`${FIELD} mt-1.5`} value={filters.action} onChange={(event) => change({ action: event.target.value })}>
              <option value="">{t("filters.allActions")}</option>
              {ACTIVITY_ACTIONS.map((action) => <option key={action} value={action}>{actions(action)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-from`} className={FIELD_LABEL}>{t("filters.from")}</label>
            <input id={`${uid}-from`} type="date" className={`${FIELD} mt-1.5`} value={filters.from} max={filters.to || undefined} onChange={(event) => change({ from: event.target.value })} />
          </div>
          <div>
            <label htmlFor={`${uid}-to`} className={FIELD_LABEL}>{t("filters.to")}</label>
            <input id={`${uid}-to`} type="date" className={`${FIELD} mt-1.5`} value={filters.to} min={filters.from || undefined} onChange={(event) => change({ to: event.target.value })} />
          </div>
          <button type="button" disabled={!filtered} onClick={() => { setFilters(NO_FILTERS); setPage(1); }} className={SECONDARY_BUTTON}>
            <FilterX size={16} aria-hidden="true" />{t("filters.clear")}
          </button>
        </form>

        {result?.error && !loading ? <ErrorBanner message={result.error || t("errLoad")} onRetry={() => setReload((value) => value + 1)} /> : null}
        {loading ? <LoadingState label={t("loading")} /> : null}
        {!loading && data && items.length === 0 ? (
          <div className="flex flex-col items-center rounded-xl border border-dashed border-(color:--ash-300) bg-(--ash-50) px-4 py-10 text-center">
            <span className="mb-3 grid size-11 place-items-center rounded-full bg-(--lime) text-(color:--ink)" aria-hidden="true"><History size={20} /></span>
            <p className="text-base font-bold tracking-tight">{t("emptyTitle")}</p>
            <p className="mt-1 max-w-md text-sm text-(color:--muted)">{t("emptyText")}</p>
          </div>
        ) : null}
        {!loading && items.length > 0 ? (
          <>
            <div className="-mx-1 overflow-x-auto px-1">
              <table className="w-full min-w-[44rem] border-collapse text-sm">
                <caption className="sr-only">{t("table.caption")}</caption>
                <thead>
                  <tr className="border-b border-(color:--line)">
                    <th scope="col" className={TH}>{t("table.when")}</th>
                    <th scope="col" className={TH}>{t("table.who")}</th>
                    <th scope="col" className={TH}>{t("table.what")}</th>
                    <th scope="col" className={`${TH} text-right`}>{t("table.credits")}</th>
                    <th scope="col" className={TH}>{t("table.detail")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-(color:--line)">
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-3 whitespace-nowrap text-(color:--muted)">{format.dateTime(item.created)}</td>
                      <td className="px-3 py-3"><span className="block max-w-48 truncate font-semibold">{item.actor.name || item.actor.email}</span></td>
                      <td className="px-3 py-3 font-medium">{labelOf(item.action)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{item.credits ? format.number(item.credits) : "—"}</td>
                      <td className="px-3 py-3 text-(color:--muted)">
                        {canOpenConversation(item, viewerRole) ? (
                          <button type="button" aria-haspopup="dialog" aria-label={t("conversation.openAria", { name: item.actor.name || item.actor.email })} onClick={() => setViewing(item)}
                            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-(color:--line) px-3 text-xs font-semibold text-(color:--ink) hover:bg-(--lime) ${viewing?.id === item.id ? "bg-(--lime)" : "bg-(--paper)"} ${FOCUS}`}>
                            <MessageSquareText size={14} aria-hidden="true" />{t("conversation.open")}
                          </button>
                        ) : <span className="block max-w-64 truncate" title={detailOf(item) || undefined}>{detailOf(item) || "—"}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav aria-label={t("pagination.label")} className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-(color:--muted)" aria-live="polite">{t("pagination.page", { page: data?.page ?? page, totalPages })}</p>
              <div className="flex gap-2">
                <button type="button" className={SECONDARY_BUTTON} disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={16} aria-hidden="true" />{t("pagination.prev")}</button>
                <button type="button" className={SECONDARY_BUTTON} disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>{t("pagination.next")}<ChevronRight size={16} aria-hidden="true" /></button>
              </div>
            </nav>
          </>
        ) : null}
      </section>
      {viewing ? <ConversationDialog item={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}
