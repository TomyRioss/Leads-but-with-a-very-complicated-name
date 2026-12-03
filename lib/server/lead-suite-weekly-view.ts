import { weekStartIso } from "@/lib/lead-suite";
import type { BusinessScope } from "@/lib/business-scope";
import { can } from "@/lib/teams";
import {
  activityFromMetrics, nextWeeklyReportAt, projectWeeklyActivity, weeklyRankIndex,
  type WeeklyActivity,
} from "@/lib/lead-suite-weekly-rank";
import { getLatestWeeklyReport, getLeadSuiteMetrics } from "@/lib/server/lead-suite";
import { countOwnOtherEntries, getWeekDistribution } from "@/lib/server/lead-suite-week-ranks";

export interface WeeklyReportView {
  weekStart: string;
  summary: string;
  suggestions: string[];
  sentAt: string | null;
  /** Mismos números del email semanal, más las respuestas de la semana. */
  stats: { contacts: number; leads: number; replies: number; meetings: number; replyRate: number; pendingFollowUps: number };
  /** Índice en WEEKLY_RANKS (0 = peor), o null si la semana no tuvo actividad. */
  rank: number | null;
}

export interface WeeklyView {
  /** Negocio al que pertenece todo lo de abajo: el cliente descarta la respuesta si ya cambió de negocio. */
  businessId: string;
  report: WeeklyReportView | null;
  /** Usuarios por rango de la semana del reporte; `sameRank` = otros usuarios con tu mismo rango. Solo conteos. */
  distribution: { counts: number[]; total: number; sameRank: number | null } | null;
  /** Predicción de la semana en curso: misma función que el reporte, con la actividad proyectada a 7 días. */
  prediction: { weekStart: string; rank: number | null; current: WeeklyActivity; projected: WeeklyActivity };
  nextReportAt: string;
}

/** Todo lo que necesita el tab "Reporte semanal" del negocio activo en un solo viaje. */
export async function getWeeklyView(scope: BusinessScope, now: Date = new Date()): Promise<WeeklyView> {
  const weekStart = weekStartIso(now);
  const weekStartMs = Date.parse(`${weekStart}T00:00:00.000Z`);
  const [latest, currentMetrics] = await Promise.all([
    getLatestWeeklyReport(scope),
    getLeadSuiteMetrics(scope, { from: new Date(weekStartMs).toISOString(), to: now.toISOString() }),
  ]);

  const current = activityFromMetrics(currentMetrics);
  const projected = projectWeeklyActivity(current, now.getTime() - weekStartMs);
  const prediction = { weekStart, rank: weeklyRankIndex(projected), current, projected };

  let report: WeeklyReportView | null = null;
  let distribution: WeeklyView["distribution"] = null;
  // El reporte guardado y sus sugerencias se calculan con todos los leads del negocio: un vendedor (sin leads_all) no los ve.
  if (latest && can(scope.role ?? "owner", "leads_all")) {
    const activity = activityFromMetrics(latest.metrics);
    // El rango sale de la misma función pura con que se guardó week_rank; si se cambian los umbrales, versionar el cálculo.
    const rank = weeklyRankIndex(activity);
    report = {
      weekStart: latest.weekStart,
      summary: latest.summary,
      suggestions: latest.suggestions,
      sentAt: latest.sentAt,
      stats: {
        contacts: latest.metrics.contactsInRange,
        leads: latest.metrics.leadsContactedInRange,
        replies: activity.replies,
        meetings: activity.meetings,
        replyRate: latest.metrics.replyRate,
        pendingFollowUps: latest.metrics.pendingFollowUps.length,
      },
      rank,
    };
    const [counts, ownOthers] = await Promise.all([
      getWeekDistribution(latest.weekStart),
      rank === null ? 0 : countOwnOtherEntries(scope.userId, scope.businessId, latest.weekStart, rank),
    ]);
    if (counts) {
      distribution = {
        counts,
        total: counts.reduce((sum, count) => sum + count, 0),
        // `counts[rank]` ya incluye tu entrada y las de tus otros negocios con el mismo rango: no son otros usuarios.
        sameRank: rank === null ? null : Math.max(0, counts[rank] - 1 - ownOthers),
      };
    }
  }

  return { businessId: scope.businessId, report, distribution, prediction, nextReportAt: new Date(nextWeeklyReportAt(now)).toISOString() };
}
