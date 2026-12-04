"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarClock, CircleAlert, Sparkles, Trophy } from "lucide-react";
import { BrandMark } from "@/app/brand-logo";
import { ErrorReportButton } from "@/app/feedback-dialog";
import { useSwr } from "@/lib/client/use-swr";
import { countdownParts, WEEKLY_RANKS, type WeeklyRankKey } from "@/lib/lead-suite-weekly-rank";
import type { WeeklyView } from "@/lib/server/lead-suite-weekly-view";
import { reportQuery } from "./lead-suite-queries";

const TICK_MS = 30_000;
const cardClass = "ls-card flex min-w-0 flex-col";
const mutedClass = "text-sm leading-relaxed text-(color:--muted)";

/** Color del valor de la predicción por rango, de peor (rojo) a mejor (verde lima de marca). Chip con fondo tenue y texto oscuro del mismo tono. */
const PREDICTION_TONE: Record<WeeklyRankKey, string> = {
  terrible: "bg-red-100 text-red-800",
  bad: "bg-orange-100 text-orange-800",
  regular: "bg-amber-100 text-amber-800",
  good: "bg-yellow-100 text-yellow-800",
  very_good: "bg-lime-100 text-lime-900",
  incredible: "bg-(--lime)/45 text-(color:--ash-950)",
  masterful: "bg-(--lime) text-(color:--ash-950) ring-1 ring-(--lime-dark)",
};

/** Cuenta regresiva al próximo reporte, con la predicción de la semana en curso (actividad proyectada a 7 días) en una línea. */
function Countdown({ nextReportAt, now, predictedRank }: { nextReportAt: string; now: number; predictedRank: number | null }) {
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
      <p className={`${mutedClass} m-0 pl-8`} data-testid="ls-weekly-prediction">
        {predictedRank === null ? (
          t("predictNone")
        ) : (
          <>
            {t("predictLabel")}:{" "}
            <span className={`inline-block rounded-full px-2 py-0.5 font-semibold ${PREDICTION_TONE[WEEKLY_RANKS[predictedRank]]}`} data-testid="ls-weekly-prediction-value" data-rank={WEEKLY_RANKS[predictedRank]}>
              {t(`ranks.${WEEKLY_RANKS[predictedRank]}`)}
            </span>
          </>
        )}
      </p>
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
  // Cacheado por negocio (lib/client/use-swr.ts): al reabrir la pestaña se ve al instante y se revalida; otro negocio nunca se muestra.
  const result = useSwr(reportQuery(t("error")), { enabled: active, reloadKey });
  const data = result.data;
  // 0 hasta el primer tick: Date.now() en el render rompe el prerender (cacheComponents). La cuenta regresiva se muestra recién con `now` real.
  const [now, setNow] = useState(0);

  // Cuenta regresiva en el cliente: solo se re-renderiza, no vuelve a pedir datos.
  const ready = Boolean(data);
  useEffect(() => {
    if (!active || !ready) return;
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, TICK_MS);
    return () => { window.clearTimeout(first); window.clearInterval(id); };
  }, [active, ready]);

  if (!data) {
    if (!result.error) return <p role="status" className="ls-state"><BrandMark className="brand-mark-loading" />{t("loading")}</p>;
    const unauthorized = result.error.status === 401;
    return (
      <div role="alert" className="ls-state ls-state-error">
        <CircleAlert size={18} aria-hidden />
        <span>{unauthorized ? t("signIn") : result.error.message}</span>
        {!unauthorized && <button type="button" className="auth-secondary-button ls-button" onClick={() => result.refresh()}>{t("retry")}</button>}
        {!unauthorized && <ErrorReportButton message={result.error.message} action="load_lead_suite_weekly_report" />}
      </div>
    );
  }
  if (now === 0) return <p role="status" className="ls-state"><BrandMark className="brand-mark-loading" />{t("loading")}</p>;

  const { report, distribution, prediction, nextReportAt } = data;
  // La semana empieza el lunes 00:00 UTC: se muestra en UTC para que la fecha no corra un día en husos al oeste.
  const weekLabel = report ? format.dateTime(new Date(`${report.weekStart}T00:00:00.000Z`), { day: "numeric", month: "short", timeZone: "UTC" }) : "";
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Countdown nextReportAt={nextReportAt} now={now} predictedRank={prediction.rank} />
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
      </div>
    </div>
  );
}
