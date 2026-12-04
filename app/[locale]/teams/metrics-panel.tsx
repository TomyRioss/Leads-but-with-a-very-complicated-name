"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChartColumn, Clock, MessageSquareReply, Target, Timer, TrendingUp, Trophy, Users, type LucideIcon } from "lucide-react";
import { CARD, ErrorBanner, LoadingState, requestJson } from "@/app/workspace/workspace-ui";
import { MetricChart, type ChartRow } from "./metrics-chart";
import { FIELD, FIELD_LABEL, RoleChip, useFormatters, useTeamError } from "./team-ui";
import type { MetricsDays, MetricsPayload, RankingKey, SellerMetrics, TeamMember } from "./teams-types";

const DAYS: MetricsDays[] = [7, 30, 90];
const RANKING_KEYS: RankingKey[] = ["leads", "activity", "answered", "progress"];
const BY_MEMBER_METRICS = ["leads", "activity", "messages", "statusChanges", "answered", "progress"] as const;
type ByMemberMetric = (typeof BY_MEMBER_METRICS)[number];
const ACTIVITY_TYPES = ["searches", "notes", "calls", "whatsapp", "emails", "scheduled", "statusChanges"] as const;
const FUNNEL_STAGES = ["assigned", "contacted", "replied", "meeting", "won"] as const;
const CHART_MEMBERS_MAX = 10;
const TH = "px-3 py-2.5 text-left text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase";

const memberLabel = (row: { name: string; email: string }) => row.name || row.email;
const messagesOf = (row: SellerMetrics) => row.whatsapp + row.emails;
const valueOf = (row: SellerMetrics, metric: ByMemberMetric) => (metric === "messages" ? messagesOf(row) : row[metric]);

function useDuration() {
  const t = useTranslations("Teams.metrics.duration");
  const tag = useLocale() === "es" ? "es-AR" : "en-US";
  return (hours: number | null) => {
    if (hours === null) return "—";
    const number = (value: number, digits: number) => value.toLocaleString(tag, { maximumFractionDigits: digits });
    if (hours < 1) return t("minutes", { value: number(Math.max(1, Math.round(hours * 60)), 0) });
    if (hours >= 48) return t("days", { value: number(hours / 24, 1) });
    return t("hours", { value: number(hours, 1) });
  };
}

function Kpi({ Icon, label, value, hint }: { Icon: LucideIcon; label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-(color:--line) bg-(--paper) p-4">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase"><Icon size={14} aria-hidden="true" />{label}</p>
      <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-(color:--muted)">{hint}</p>
    </div>
  );
}

function Ranking({ data, filtered }: { data: MetricsPayload; filtered: boolean }) {
  const t = useTranslations("Teams.metrics.ranking");
  const format = useFormatters();
  return (
    <section aria-labelledby="team-metrics-ranking" className={CARD}>
      <h3 id="team-metrics-ranking" className="flex items-center gap-2 text-base font-bold tracking-tight"><Trophy size={17} aria-hidden="true" />{t("title")}</h3>
      <p className="mt-0.5 mb-4 text-sm text-(color:--muted)">{filtered ? t("filtered") : t("intro")}</p>
      {filtered ? null : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {RANKING_KEYS.map((key) => {
            const list = data.rankings[key];
            return (
              <div key={key} data-ranking={key}>
                <h4 className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase">{t(key)}</h4>
                {list.length === 0 ? <p className="text-sm text-(color:--muted)">{t("empty")}</p> : (
                  <ol className="grid gap-1.5">
                    {list.map((entry) => (
                      <li key={entry.userId} className="flex min-h-10 items-center gap-2.5 rounded-lg bg-(--ash-50) px-2.5 py-1.5">
                        <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums ${entry.position === 1 ? "bg-(--lime) text-(color:--ink)" : "bg-(--ash-200) text-(color:--ash-800)"}`} aria-label={t("position", { position: entry.position })}>{entry.position}</span>
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{entry.name}</span>
                        <span className="shrink-0 text-sm font-bold tabular-nums">{format.number(entry.value)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function DetailTable({ data }: { data: MetricsPayload }) {
  const t = useTranslations("Teams.metrics.table");
  const format = useFormatters();
  const duration = useDuration();
  const rate = (row: { answered: number; funnel: { count: number }[] }) => (row.funnel[1].count > 0 ? `${Math.round((row.answered / row.funnel[1].count) * 100)}%` : "—");
  const cells = (row: SellerMetrics | (typeof data)["team"]) => (
    <>
      <td className="px-3 py-3 text-right tabular-nums">{format.number(row.leads)}</td>
      <td className="px-3 py-3 text-right font-semibold tabular-nums">{format.number(row.activity)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{format.number(row.whatsapp + row.emails)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{format.number(row.notes)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{format.number(row.calls)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{format.number(row.statusChanges)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{format.number(row.answered)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{format.number(row.progress)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{rate(row)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{duration(row.firstContactHours)}</td>
      <td className="px-3 py-3 text-right tabular-nums">{duration(row.replyHours)}</td>
    </>
  );
  return (
    <section aria-labelledby="team-metrics-table" className={CARD}>
      <h3 id="team-metrics-table" className="mb-3 text-base font-bold tracking-tight">{t("title")}</h3>
      <div className="-mx-1 overflow-x-auto px-1">
        <table className="w-full min-w-[60rem] border-collapse text-sm">
          <caption className="sr-only">{t("caption")}</caption>
          <thead>
            <tr className="border-b border-(color:--line)">
              <th scope="col" className={TH}>{t("member")}</th>
              {(["leads", "activity", "messages", "notes", "calls", "stages", "answered", "progress", "answerRate", "firstContact", "reply"] as const).map((key) => <th key={key} scope="col" className={`${TH} text-right`}>{t(key)}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-(color:--line)">
            {data.members.map((row) => (
              <tr key={row.userId}>
                <th scope="row" className="px-3 py-3 text-left font-normal">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="max-w-48 min-w-0 truncate font-semibold">{memberLabel(row)}</span>
                    {row.role === "owner" || row.role === "admin" || row.role === "seller" ? <RoleChip role={row.role} /> : null}
                  </span>
                </th>
                {cells(row)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-(color:--ash-300) bg-(--ash-50)">
              <th scope="row" className="px-3 py-3 text-left font-bold">{t("total")}</th>
              {cells(data.team)}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export function MetricsPanel({ members }: { members: TeamMember[] }) {
  const t = useTranslations("Teams.metrics");
  const errorMessage = useTeamError();
  const format = useFormatters();
  const duration = useDuration();
  const locale = useLocale();
  const uid = useId();
  const [days, setDays] = useState<MetricsDays>(30);
  const [member, setMember] = useState("");
  const [metric, setMetric] = useState<ByMemberMetric>("activity");
  const [reload, setReload] = useState(0);
  const query = `days=${days}${member ? `&member=${encodeURIComponent(member)}` : ""}`;
  const key = `${query}|${reload}`;
  const [result, setResult] = useState<{ key: string; data?: MetricsPayload; error?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void requestJson<MetricsPayload>(`/api/teams/metrics?${query}`, { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      setResult(response.ok ? { key, data: response.data } : { key, error: errorMessage(response.error, response.status) || t("errLoad") });
    });
    return () => controller.abort();
  }, [key, query, errorMessage, t]);

  const loading = result?.key !== key;
  const data = result?.data;
  const dayFormat = useMemo(() => new Intl.DateTimeFormat(locale === "es" ? "es-AR" : "en-US", { day: "numeric", month: "short", timeZone: "UTC" }), [locale]);

  const memberRows = useMemo<ChartRow[]>(() => {
    if (!data) return [];
    const sorted = [...data.members].sort((a, b) => valueOf(b, metric) - valueOf(a, metric));
    const top = sorted.slice(0, CHART_MEMBERS_MAX);
    const rest = sorted.slice(CHART_MEMBERS_MAX).reduce((sum, row) => sum + valueOf(row, metric), 0);
    const rows: ChartRow[] = top.map((row) => ({ name: memberLabel(row), value: valueOf(row, metric) }));
    if (rest > 0) rows.push({ name: t("chart.others"), value: rest });
    return rows;
  }, [data, metric, t]);
  const typeRows = useMemo<ChartRow[]>(() => (data ? ACTIVITY_TYPES.map((type) => ({ name: t(`type.${type}`), value: data.team[type] })) : []), [data, t]);
  const dayRows = useMemo<ChartRow[]>(() => (data ? data.series.map((point) => ({ ...point, name: dayFormat.format(new Date(`${point.day}T00:00:00Z`)) })) : []), [data, dayFormat]);
  const funnelRows = useMemo<ChartRow[]>(() => (data ? FUNNEL_STAGES.map((stage, index) => ({ name: t(`stage.${stage}`), value: data.team.funnel[index]?.count ?? 0 })) : []), [data, t]);

  const filtered = Boolean(member);
  const hasAnything = data ? data.team.activity + data.team.leads + data.team.answered + data.team.funnel[0].count > 0 : false;
  const valueSeries = [{ key: "value", label: t(`metric.${metric}`) }];
  const count = format.number;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <section aria-labelledby="team-metrics-title" className={CARD}>
        <h2 id="team-metrics-title" className="mb-1 text-lg font-bold tracking-tight">{t("title")}</h2>
        <p className="mb-4 max-w-2xl text-sm text-(color:--muted)">{t("intro")}</p>
        <form role="search" aria-label={t("filters.label")} className="grid gap-3 sm:grid-cols-[auto_minmax(0,16rem)] sm:items-end" onSubmit={(event) => event.preventDefault()}>
          <div>
            <span id={`${uid}-period`} className={FIELD_LABEL}>{t("filters.period")}</span>
            <div role="radiogroup" aria-labelledby={`${uid}-period`} className="mt-1.5 inline-flex rounded-lg border border-(color:--line) bg-(--ash-50) p-0.5">
              {DAYS.map((option) => (
                <button key={option} type="button" role="radio" aria-checked={days === option} onClick={() => setDays(option)}
                  className={`inline-flex min-h-10 items-center rounded-md px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink) ${days === option ? "bg-(--paper) text-(color:--ink) shadow-[0_1px_2px_rgb(23_25_24/0.12)]" : "text-(color:--muted) hover:text-(color:--ink)"}`}>
                  {t("filters.days", { days: option })}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor={`${uid}-member`} className={FIELD_LABEL}>{t("filters.member")}</label>
            <select id={`${uid}-member`} className={`${FIELD} mt-1.5`} value={member} onChange={(event) => setMember(event.target.value)}>
              <option value="">{t("filters.allMembers")}</option>
              {members.map((item) => <option key={item.userId} value={item.userId}>{item.name || item.email}</option>)}
            </select>
          </div>
        </form>
      </section>

      {result?.error && !loading ? <ErrorBanner message={result.error} onRetry={() => setReload((value) => value + 1)} /> : null}
      {loading && !data ? <LoadingState label={t("loading")} /> : null}
      {data && !result?.error ? (
        <div className={`grid grid-cols-[minmax(0,1fr)] gap-5 ${loading ? "opacity-60" : ""}`} aria-busy={loading} data-testid="team-metrics">
          {data.truncated ? <p role="status" className="rounded-xl border border-(color:--ash-300) bg-(--ash-50) px-4 py-3 text-sm text-(color:--ash-800)">{t("truncated")}</p> : null}
          {data.unavailable.length ? <p role="status" className="rounded-xl border border-(color:--ash-300) bg-(--ash-50) px-4 py-3 text-sm text-(color:--ash-800)">{t("unavailable")}</p> : null}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Kpi Icon={Users} label={t("kpi.leads")} value={count(data.team.leads)} hint={t("kpi.leadsHint")} />
            <Kpi Icon={TrendingUp} label={t("kpi.activity")} value={count(data.team.activity)} hint={t("kpi.activityHint")} />
            <Kpi Icon={MessageSquareReply} label={t("kpi.answered")} value={count(data.team.answered)} hint={t("kpi.answeredHint")} />
            <Kpi Icon={Target} label={t("kpi.progress")} value={count(data.team.progress)} hint={t("kpi.progressHint")} />
            <Kpi Icon={Timer} label={t("kpi.firstContact")} value={data.team.firstContactHours === null ? t("kpi.none") : duration(data.team.firstContactHours)} hint={t("kpi.firstContactHint")} />
            <Kpi Icon={Clock} label={t("kpi.reply")} value={data.team.replyHours === null ? t("kpi.none") : duration(data.team.replyHours)} hint={t("kpi.replyHint")} />
          </div>

          {hasAnything ? null : (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-(color:--ash-300) bg-(--ash-50) px-4 py-10 text-center">
              <span className="mb-3 grid size-11 place-items-center rounded-full bg-(--lime) text-(color:--ink)" aria-hidden="true"><ChartColumn size={20} /></span>
              <p className="text-base font-bold tracking-tight">{t("emptyTitle")}</p>
              <p className="mt-1 max-w-md text-sm text-(color:--muted)">{t("emptyText")}</p>
            </div>
          )}

          <Ranking data={data} filtered={filtered} />

          <div className="grid gap-5 xl:grid-cols-2">
            <MetricChart title={t("chart.byMember")} rows={memberRows} series={valueSeries} format={count}
              control={(
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={FIELD_LABEL}>{t("chart.metric")}</span>
                  <select className={`${FIELD} !w-auto`} value={metric} onChange={(event) => setMetric(event.target.value as ByMemberMetric)}>
                    {BY_MEMBER_METRICS.map((option) => <option key={option} value={option}>{t(`metric.${option}`)}</option>)}
                  </select>
                </label>
              )} />
            <MetricChart title={t("chart.byType")} rows={typeRows} series={[{ key: "value", label: t("chart.byType") }]} format={count} defaultKind="pie" />
            <MetricChart title={t("chart.byDay")} rows={dayRows} series={[{ key: "activity", label: t("series.activity") }, { key: "messages", label: t("series.messages") }, { key: "answered", label: t("series.answered") }, { key: "progress", label: t("series.progress") }]}
              pieBy="series" defaultKind="line" format={count} />
            <MetricChart title={t("chart.funnel")} hint={t("chart.funnelHint")} rows={funnelRows} series={[{ key: "value", label: t("chart.funnel") }]} format={count}
              footer={(
                <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-(color:--muted)">
                  {data.team.funnel.slice(1).map((step) => (
                    <li key={step.stage}><span className="font-semibold text-(color:--ink)">{t(`stage.${step.stage}`)}</span> {step.rate === null ? "—" : `${step.rate.toLocaleString(locale === "es" ? "es-AR" : "en-US", { maximumFractionDigits: 1 })}%`}</li>
                  ))}
                </ul>
              )} />
          </div>

          <DetailTable data={data} />
        </div>
      ) : null}
    </div>
  );
}
