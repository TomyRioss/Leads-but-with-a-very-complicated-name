// Rango semanal de Lead Suite: función pura, sin dependencias. La semana es la misma del reporte por email
// (lunes 00:00 UTC a domingo 23:59:59.999 UTC). Se usa para el reporte cerrado y para la predicción de la semana en curso.

/** De peor a mejor. Los textos viven en messages/lead-suite (`weekly.ranks.<clave>`). */
export const WEEKLY_RANKS = ["terrible", "bad", "regular", "good", "very_good", "incredible", "masterful"] as const;
export type WeeklyRankKey = (typeof WEEKLY_RANKS)[number];

/** Puntos por actividad de la semana: cada respuesta vale 5 contactos y cada reunión o venta, 15. */
export const WEEKLY_SCORE_WEIGHTS = { contact: 1, reply: 5, meeting: 15 } as const;

/** Puntaje mínimo (inclusivo) de cada rango, en el orden de WEEKLY_RANKS. Con 0 de actividad no hay rango. */
export const WEEKLY_RANK_MIN_SCORES = [1, 10, 25, 50, 100, 200, 350] as const;

/** Proyección lineal: la semana en curso se escala a 7 días, con un mínimo de 1 día transcurrido para no inflar el lunes. */
export const WEEK_MS = 7 * 86_400_000;
export const MIN_PROJECTION_ELAPSED_MS = 86_400_000;

/** Día (0 = domingo) y hora UTC del cron de vercel.json ("0 12 * * 1"). Mantenerlos iguales. */
export const WEEKLY_REPORT_CRON = { weekday: 1, hourUtc: 12 } as const;

export interface WeeklyActivity {
  /** Contactos registrados en la semana. */
  contacts: number;
  /** Leads distintos con respuesta humana en la semana. */
  replies: number;
  /** Leads distintos con reunión o venta en la semana. */
  meetings: number;
}

export interface WeeklyActivitySource {
  contactsInRange: number;
  leadsContactedInRange: number;
  replyRate: number;
  repliesInRange?: number;
  meetingsInRange?: number;
}

/** Actividad de una semana desde sus métricas. Los reportes viejos no guardaron respuestas: se estiman con la tasa. */
export function activityFromMetrics(metrics: WeeklyActivitySource): WeeklyActivity {
  return {
    contacts: metrics.contactsInRange,
    replies: metrics.repliesInRange ?? Math.round(Math.min(1, Math.max(0, metrics.replyRate)) * metrics.leadsContactedInRange),
    meetings: metrics.meetingsInRange ?? 0,
  };
}

export function weeklyScore(activity: WeeklyActivity): number {
  return activity.contacts * WEEKLY_SCORE_WEIGHTS.contact + activity.replies * WEEKLY_SCORE_WEIGHTS.reply + activity.meetings * WEEKLY_SCORE_WEIGHTS.meeting;
}

/** Índice del rango (0 = Terribles … 6 = Magistrales), o null si la semana no tuvo actividad: no se rankea. */
export function weeklyRankIndex(activity: WeeklyActivity): number | null {
  const score = weeklyScore(activity);
  if (!(score > 0)) return null;
  let index = 0;
  for (let i = 0; i < WEEKLY_RANK_MIN_SCORES.length; i++) if (score >= WEEKLY_RANK_MIN_SCORES[i]) index = i;
  return index;
}

/** Valor guardado en lead_suite_reports.week_rank: 1..7, o 0 si no se rankeó (un number de PocketBase no puede ser null). */
export const storedRank = (index: number | null): number => (index === null ? 0 : index + 1);
export const indexFromStoredRank = (stored: unknown): number | null =>
  typeof stored === "number" && Number.isInteger(stored) && stored >= 1 && stored <= WEEKLY_RANKS.length ? stored - 1 : null;

/** Actividad de la semana en curso proyectada a 7 días. `elapsedMs` = tiempo desde el lunes 00:00 UTC. */
export function projectWeeklyActivity(activity: WeeklyActivity, elapsedMs: number): WeeklyActivity {
  const elapsed = Math.min(WEEK_MS, Math.max(MIN_PROJECTION_ELAPSED_MS, Number.isFinite(elapsedMs) ? elapsedMs : MIN_PROJECTION_ELAPSED_MS));
  const factor = WEEK_MS / elapsed;
  return {
    contacts: Math.round(activity.contacts * factor),
    replies: Math.round(activity.replies * factor),
    meetings: Math.round(activity.meetings * factor),
  };
}

/** Próximo envío del reporte (ms epoch UTC), estrictamente posterior a `now`. */
export function nextWeeklyReportAt(now: Date | number): number {
  const time = typeof now === "number" ? now : now.getTime();
  const d = new Date(time);
  let candidate = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), WEEKLY_REPORT_CRON.hourUtc);
  candidate += ((WEEKLY_REPORT_CRON.weekday - d.getUTCDay() + 7) % 7) * 86_400_000;
  return candidate > time ? candidate : candidate + WEEK_MS;
}

/** Cuenta regresiva en días y horas enteros (redondeo hacia abajo), nunca negativa. */
export function countdownParts(remainingMs: number): { days: number; hours: number } {
  const total = Math.max(0, Math.floor(remainingMs / 3_600_000));
  return { days: Math.floor(total / 24), hours: total % 24 };
}
