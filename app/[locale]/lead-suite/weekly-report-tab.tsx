"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarClock, CircleAlert, Sparkles, Trophy } from "lucide-react";
import { BrandMark } from "@/app/brand-logo";
import { ErrorReportButton } from "@/app/feedback-dialog";
import { isForActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { countdownParts, WEEKLY_RANKS } from "@/lib/lead-suite-weekly-rank";
import type { WeeklyView } from "@/lib/server/lead-suite-weekly-view";

type State = { status: "loading" } | { status: "error"; message: string; unauthorized: boolean } | { status: "ready"; data: WeeklyView };

const TICK_MS = 30_000;
const cardClass = "ls-card flex min-w-0 flex-col";
const mutedClass = "text-sm leading-relaxed text-(color:--muted)";

/** Escala completa de los 7 rangos, de peor a mejor, con el rango resaltado. */
function RankScale({ rank }: { rank: number | null }) {
  const t = useTranslations("leadSuite.weekly");
  return (
    <ol aria-label={t("scaleLabel")} className="flex flex-wrap gap-2">
      {WEEKLY_RANKS.map((key, index) => {
        const selected = index === rank;
        return (
          <li
            key={key}
            aria-current={selected ? "true" : undefined}
            data-selected={selected ? "true" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${selected ? "border-(--lime-dark) bg-(--lime) font-semibold text-(--ash-950)" : "border-(--line) text-(color:--muted)"}`}
          >
            {selected && <Trophy size={13} aria-hidden />}
            {t(`ranks.${key}`)}
            {selected && <span className="sr-only"> ({t("predicted")})</span>}
          </li>
        );
      })}
    </ol>
  );
}

function Countdown({ nextReportAt, now }: { nextReportAt: string; now: number }) {
  const t = useTranslations("leadSuite.weekly");
  const format = useFormatter();
  const target = Date.parse(nextReportAt);
  const { days, hours } = countdownParts(target - now);
  return (
    <section className={`${cardClass} gap-1`} aria-label={t("nextTitle")} data-testid="ls-weekly-countdown">
      <div className="flex items-center gap-3">
        <CalendarClock size={20} aria-hidden className="shrink-0 text-(color:--ash-700)" />
        <p className="m-0 text-xl font-semibold tracking-tight text-(color:--ink)">{t("nextIn", { days, hours })}</p>
      </div>
      <p className={`${mutedClass} m-0 pl-8`}>
        {t("nextAt", { date: format.dateTime(new Date(target), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) })}
      </p>
    </section>
  );
}

function Prediction({ prediction }: { prediction: WeeklyView["prediction"] }) {
  const t = useTranslations("leadSuite.weekly");
  const format = useFormatter();
  const { rank, current, projected } = prediction;
  return (
    <section className={`${cardClass} gap-3`} aria-label={t("predictTitle")} data-testid="ls-weekly-prediction">
      <h2 className="ls-card-title m-0">{t("predictTitle")}</h2>
      <RankScale rank={rank} />
      {rank === null ? (
        <p className={`${mutedClass} m-0`}>{t("predictNone")}</p>
      ) : (
        <>
          <p className="m-0 text-base font-semibold text-(color:--ink)">{t("predictSentence", { rank: t(`ranks.${WEEKLY_RANKS[rank]}`) })}</p>
          <p className={`${mutedClass} m-0`}>
            {t("predictDetail", {
              contacts: format.number(current.contacts),
              replies: format.number(current.replies),
              projectedContacts: format.number(projected.contacts),
              projectedReplies: format.number(projected.replies),
            })}
          </p>
        </>
      )}
      <p className="m-0 text-xs text-(color:--muted)">{t("predictHint")}</p>
    </section>
  );
}

/** Barras con divs: cuántos usuarios de Leadta obtuvo cada rango en la semana del reporte. */
function Community({ distribution, rank, weekLabel }: { distribution: WeeklyView["distribution"]; rank: number | null; weekLabel: string }) {
  const t = useTranslations("leadSuite.weekly");
  const format = useFormatter();
  const max = distribution ? Math.max(1, ...distribution.counts) : 1;
  const rankName = rank === null ? "" : t(`ranks.${WEEKLY_RANKS[rank]}`);
  return (
    <section className={`${cardClass} gap-3`} aria-label={t("communityTitle")} data-testid="ls-weekly-community">
      <h2 className="ls-card-title m-0">{t("communityTitle")}</h2>
      {!distribution ? (
        <p className={`${mutedClass} m-0`}>{t("communityEmpty")}</p>
      ) : (
        <>
          {rank !== null && (
            <p className="m-0 text-base font-semibold text-(color:--ink)" data-testid="ls-weekly-same-rank">
              {distribution.sameRank ? t("sameRank", { count: distribution.sameRank, rank: rankName }) : t("onlyYou", { rank: rankName })}
            </p>
          )}
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {WEEKLY_RANKS.map((key, index) => {
              const count = distribution.counts[index] ?? 0;
              const mine = index === rank;
              return (
                <li key={key} className="grid grid-cols-[minmax(5.5rem,8rem)_1fr_auto] items-center gap-3 text-sm" data-mine={mine ? "true" : undefined}>
                  <span className={`truncate ${mine ? "font-semibold text-(color:--ink)" : "text-(color:--muted)"}`}>
                    {t(`ranks.${key}`)}
                    {mine && <span className="sr-only"> ({t("yourRank")})</span>}
                  </span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-(--ash-150)" aria-hidden>
                    <span className={`block h-full rounded-full ${mine ? "bg-(--lime-dark)" : "bg-(--ash-500)"}`} style={{ width: `${count ? Math.max(3, (count / max) * 100) : 0}%` }} />
                  </span>
                  <span className={`min-w-6 text-right tabular-nums ${mine ? "font-semibold text-(color:--ink)" : "text-(color:--muted)"}`}>{format.number(count)}</span>
                </li>
              );
            })}
          </ul>
          <p className="m-0 text-xs text-(color:--muted)">{t("communityHint", { date: weekLabel })}</p>
        </>
      )}
    </section>
  );
}

function LastReport({ report, weekLabel }: { report: NonNullable<WeeklyView["report"]>; weekLabel: string }) {
  const t = useTranslations("leadSuite");
  const format = useFormatter();
  const { stats, rank } = report;
  const items: [string, string][] = [
    [t("weekly.statContacts"), format.number(stats.contacts)],
    [t("weekly.statLeads"), format.number(stats.leads)],
    [t("weekly.statReplies"), format.number(stats.replies)],
    [t("weekly.statReplyRate"), format.number(stats.replyRate, { style: "percent", maximumFractionDigits: 0 })],
    [t("weekly.statPending"), format.number(stats.pendingFollowUps)],
  ];
  return (
    <section className={`${cardClass} ls-report gap-3`} aria-label={t("report")} data-testid="ls-weekly-last-report">
      <h2 className="ls-card-title m-0"><Sparkles size={15} aria-hidden />{t("report")} <span className="ls-muted">{t("reportWeek", { date: weekLabel })}</span></h2>
      {rank === null ? (
        <p className={`${mutedClass} m-0`}>{t("weekly.unranked")}</p>
      ) : (
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-(color:--muted)">
          {t("weekly.rankLabel")}
          <span className="inline-flex items-center gap-1.5 rounded-full bg-(--lime) px-3 py-1 font-semibold text-(--ash-950)" data-testid="ls-weekly-rank"><Trophy size={13} aria-hidden />{t(`weekly.ranks.${WEEKLY_RANKS[rank]}`)}</span>
        </p>
      )}
      <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {items.map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-[10px] border border-(--line) px-3 py-2">
            <dt className="text-xs text-(color:--muted)">{label}</dt>
            <dd className="m-0 text-lg font-semibold tabular-nums text-(color:--ink)">{value}</dd>
          </div>
        ))}
      </dl>
      {report.summary && <p className="m-0">{report.summary}</p>}
      {report.suggestions.length > 0 && (
        <>
          <h3 className="m-0">{t("suggestions")}</h3>
          <ul>{report.suggestions.map((suggestion, index) => <li key={index}>{suggestion}</li>)}</ul>
        </>
      )}
    </section>
  );
}

/** Tab "Reporte semanal": un solo fetch a /api/lead-suite/report cada vez que se abre; la cuenta regresiva corre en el cliente. */
export function LeadSuiteWeeklyTab({ active, reloadKey, onGoToLeads }: { active: boolean; reloadKey: number; onGoToLeads: () => void }) {
  const t = useTranslations("leadSuite");
  const format = useFormatter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [retryKey, setRetryKey] = useState(0);
  // 0 hasta que llega el reporte: Date.now() en el render rompe el prerender (cacheComponents). Countdown solo se monta en "ready", tras setNow(Date.now()).
  const [now, setNow] = useState(0);
  // El reporte es del negocio activo: al cambiar de negocio se descarta el anterior y se vuelve a cargar.
  const businessId = useActiveBusinessId();
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setState({ status: "loading" });
  }

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/lead-suite/report", { cache: "no-store" });
        const body = await response.json().catch(() => null) as (WeeklyView & { error?: string; businessId?: string }) | null;
        if (cancelled || !isForActiveBusiness(businessId, body?.businessId)) return;
        if (!response.ok || !body?.prediction) setState({ status: "error", message: body?.error || t("error"), unauthorized: response.status === 401 });
        else {
          setNow(Date.now());
          setState({ status: "ready", data: body });
        }
      } catch {
        if (!cancelled) setState({ status: "error", message: t("error"), unauthorized: false });
      }
    })();
    return () => { cancelled = true; };
  }, [active, reloadKey, retryKey, businessId, t]);

  // Cuenta regresiva en el cliente: solo se re-renderiza, no vuelve a pedir datos.
  const ready = state.status === "ready";
  useEffect(() => {
    if (!active || !ready) return;
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, [active, ready]);

  if (state.status === "loading") return <p role="status" className="ls-state"><BrandMark className="brand-mark-loading" />{t("loading")}</p>;
  if (state.status === "error") {
    return (
      <div role="alert" className="ls-state ls-state-error">
        <CircleAlert size={18} aria-hidden />
        <span>{state.unauthorized ? t("signIn") : state.message}</span>
        {!state.unauthorized && <button type="button" className="auth-secondary-button ls-button" onClick={() => setRetryKey((key) => key + 1)}>{t("retry")}</button>}
        {!state.unauthorized && <ErrorReportButton message={state.message} action="load_lead_suite_weekly_report" />}
      </div>
    );
  }

  const { report, distribution, prediction, nextReportAt } = state.data;
  // La semana empieza el lunes 00:00 UTC: se muestra en UTC para que la fecha no corra un día en husos al oeste.
  const weekLabel = report ? format.dateTime(new Date(`${report.weekStart}T00:00:00.000Z`), { day: "numeric", month: "short", timeZone: "UTC" }) : "";
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Countdown nextReportAt={nextReportAt} now={now} />
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          {report ? (
            <>
              <LastReport report={report} weekLabel={weekLabel} />
              <Community distribution={distribution} rank={report.rank} weekLabel={weekLabel} />
            </>
          ) : (
            <div className="ls-empty" data-testid="ls-weekly-empty">
              <Sparkles size={22} aria-hidden />
              <h2>{t("reportEmptyTitle")}</h2>
              <p>{t("reportEmptyBody")}</p>
              <button type="button" className="auth-secondary-button ls-button ls-empty-action" onClick={onGoToLeads}>{t("goToLeads")}</button>
            </div>
          )}
        </div>
        <Prediction prediction={prediction} />
      </div>
    </div>
  );
}
