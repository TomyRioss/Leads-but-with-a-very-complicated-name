// Métricas de Equipos: parte pura (sin red) que agrega eventos de team_activity, lotes y leads por vendedor y por equipo.
// El selfcheck la corre con node plano (lib/teams-metrics.selfcheck.mjs); la lectura de PocketBase vive en lib/server/teams/metrics-query.ts.

export const METRICS_RANGES = [7, 30, 90] as const;
export type MetricsRange = (typeof METRICS_RANGES)[number];
export const DEFAULT_METRICS_RANGE: MetricsRange = 30;
export const RANKING_SIZE = 5;

const DAY_MS = 86_400_000;
const BUENOS_AIRES_OFFSET_MS = 3 * 3_600_000; // UTC-3 sin horario de verano (igual que monthStartIso)
const USER_ID = /^[a-zA-Z0-9]{1,30}$/;

export type MetricsParams = { days: MetricsRange; member: string };

/** Query string -> parámetros válidos (days 7/30/90, member = id de usuario opcional); null si algún valor es inválido. */
export function parseMetricsParams(params: URLSearchParams): MetricsParams | null {
  const raw = params.get("days");
  const days = raw === null || raw === "" ? DEFAULT_METRICS_RANGE : Number(raw);
  if (!(METRICS_RANGES as readonly number[]).includes(days)) return null;
  const member = params.get("member") ?? "";
  if (member && !USER_ID.test(member)) return null;
  return { days: days as MetricsRange, member };
}

// ---------- Acciones que cuentan ----------

/** Acciones de trabajo comercial (lo que mide "actividad"). Quedan afuera gestión del equipo, exportaciones, cambio de negocio y reembolsos. */
export const WORK_ACTIONS = [
  "lead_search", "people_search", "lead_analysis", "leadtita_message", "lead_status_change", "lead_update", "lead_contact_note",
  "message_sent_whatsapp", "message_sent_email", "message_scheduled", "campaign_create", "proposal_create",
] as const;
const WORK_SET: ReadonlySet<string> = new Set(WORK_ACTIONS);
const SEARCH_SET: ReadonlySet<string> = new Set(["lead_search", "people_search"]);

// Etapas del flujo CRM de Lead Suite (leads.contact_status). "lost" es terminal y no suma progreso.
const STAGE_RANK: Record<string, number> = { not_contacted: 0, contacted: 1, replied: 2, meeting: 3, won: 4 };
const REPLY_SET: ReadonlySet<string> = new Set(["replied", "meeting", "won"]);
const STAGE_ENTRY_KEYS = ["contacted", "replied", "meeting", "won", "lost"] as const;
export type StageEntryKey = (typeof STAGE_ENTRY_KEYS)[number];

// ---------- Entradas ----------

export type MetricsMember = { userId: string; name: string; email: string; role: string };
export type MetricsEvent = { actor: string; action: string; targetId: string; meta: Record<string, unknown>; created: string };
export type MetricsBatch = { id: string; createdBy: string; resultCount: number; createdAt: string };
export type MetricsLead = { id: string; batch: string; status: string; createdAt: string };
export type MetricsInput = {
  members: MetricsMember[];
  events: MetricsEvent[];
  batches: MetricsBatch[];
  leads: MetricsLead[];
  now: Date;
  days: MetricsRange;
};

// ---------- Salidas ----------

export type FunnelStep = { stage: "assigned" | "contacted" | "replied" | "meeting" | "won"; count: number; /** % respecto del paso anterior (0-100); null sin base o en "assigned". */ rate: number | null };
export type StatusCounts = { not_contacted: number; contacted: number; replied: number; meeting: number; won: number; lost: number };

export type MetricsTotals = {
  leads: number;
  batches: number;
  activity: number;
  searches: number;
  notes: number;
  calls: number;
  whatsapp: number;
  emails: number;
  scheduled: number;
  statusChanges: number;
  answered: number;
  progress: number;
  stageEntries: Record<StageEntryKey, number>;
  statuses: StatusCounts;
  funnel: FunnelStep[];
  /** Mediana en horas desde que se creó el lead hasta el primer contacto registrado; null sin muestras. */
  firstContactHours: number | null;
  /** Mediana en horas desde el primer contacto hasta la primera respuesta del lead; null sin muestras. */
  replyHours: number | null;
};
export type SellerMetrics = MetricsTotals & { userId: string; name: string; email: string; role: string };
export type SeriesPoint = { day: string; leads: number; activity: number; answered: number; progress: number; messages: number };
export type RankEntry = { position: number; userId: string; name: string; value: number };
export type RankingKey = "leads" | "activity" | "answered" | "progress";
export const RANKING_KEYS: readonly RankingKey[] = ["leads", "activity", "answered", "progress"];
export type TeamMetrics = {
  team: MetricsTotals;
  members: SellerMetrics[];
  series: SeriesPoint[];
  rankings: Record<RankingKey, RankEntry[]>;
};

// ---------- Utilidades ----------

const finite = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const time = (value: string): number => {
  const ms = value ? Date.parse(value.includes("T") ? value : value.replace(" ", "T")) : NaN;
  return Number.isFinite(ms) ? ms : NaN;
};
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Día calendario (YYYY-MM-DD) en hora de Buenos Aires. */
export function dayKey(ms: number): string {
  return new Date(ms - BUENOS_AIRES_OFFSET_MS).toISOString().slice(0, 10);
}

/** Mediana de una lista de números; null si está vacía. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const emptyStatuses = (): StatusCounts => ({ not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 });

/** Embudo por etapa alcanzada: contactados = todo salvo "sin contactar"; respondieron = replied + meeting + won; reunión = meeting + won; ganados = won. "lost" cuenta como contactado. */
export function buildFunnel(statuses: StatusCounts): FunnelStep[] {
  const total = statuses.not_contacted + statuses.contacted + statuses.replied + statuses.meeting + statuses.won + statuses.lost;
  const counts = {
    assigned: total,
    contacted: total - statuses.not_contacted,
    replied: statuses.replied + statuses.meeting + statuses.won,
    meeting: statuses.meeting + statuses.won,
    won: statuses.won,
  };
  const order = ["assigned", "contacted", "replied", "meeting", "won"] as const;
  return order.map((stage, index) => {
    const previous = index === 0 ? 0 : counts[order[index - 1]];
    return { stage, count: counts[stage], rate: index === 0 || previous === 0 ? null : round1((counts[stage] / previous) * 100) };
  });
}

type Accumulator = {
  totals: Omit<MetricsTotals, "funnel" | "firstContactHours" | "replyHours">;
  answeredLeads: Set<string>;
  firstContact: number[];
  reply: number[];
};

function emptyAccumulator(): Accumulator {
  return {
    totals: {
      leads: 0, batches: 0, activity: 0, searches: 0, notes: 0, calls: 0, whatsapp: 0, emails: 0, scheduled: 0, statusChanges: 0, answered: 0, progress: 0,
      stageEntries: { contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
      statuses: emptyStatuses(),
    },
    answeredLeads: new Set(),
    firstContact: [],
    reply: [],
  };
}

const countOf = (meta: Record<string, unknown>) => {
  const count = finite(meta.count);
  return count >= 1 ? Math.floor(count) : 1;
};

function finish(acc: Accumulator): MetricsTotals {
  const firstContact = median(acc.firstContact);
  const reply = median(acc.reply);
  return {
    ...acc.totals,
    answered: acc.answeredLeads.size,
    funnel: buildFunnel(acc.totals.statuses),
    firstContactHours: firstContact === null ? null : round1(firstContact),
    replyHours: reply === null ? null : round1(reply),
  };
}

/** Ranking de los mejores (posición de competencia: los empates comparten posición). Solo valores > 0, desempate por nombre. */
export function rankTop(entries: { userId: string; name: string; value: number }[], size: number = RANKING_SIZE): RankEntry[] {
  const sorted = entries.filter((entry) => entry.value > 0).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const ranked: RankEntry[] = [];
  let position = 0;
  sorted.forEach((entry, index) => {
    if (index === 0 || sorted[index - 1].value !== entry.value) position = index + 1;
    if (position <= size) ranked.push({ position, userId: entry.userId, name: entry.name, value: entry.value });
  });
  return ranked;
}

/**
 * Agrega todo en una sola pasada por fuente (sin consultas por vendedor).
 * - leads / batches: lotes que creó cada miembro en el rango (result_count).
 * - activity: eventos de trabajo del rango; notes/calls/mensajes/estados salen de la acción y su meta.
 * - answered: leads distintos que el miembro pasó a replied, meeting o won.
 * - progress: suma de etapas avanzadas en los cambios de estado del miembro (lost no suma).
 * - statuses / funnel: estado actual de los leads de sus lotes.
 */
export function buildTeamMetrics(input: MetricsInput): TeamMetrics {
  const { members, now, days } = input;
  const nowMs = now.getTime();
  const fromMs = nowMs - days * DAY_MS;
  const accs = new Map<string, Accumulator>();
  const team = emptyAccumulator();
  const accOf = (userId: string) => {
    let acc = accs.get(userId);
    if (!acc) {
      acc = emptyAccumulator();
      accs.set(userId, acc);
    }
    return acc;
  };
  for (const member of members) accOf(member.userId);

  // Serie diaria completa del rango (también los días sin nada).
  const series = new Map<string, SeriesPoint>();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const key = dayKey(nowMs - offset * DAY_MS);
    series.set(key, { day: key, leads: 0, activity: 0, answered: 0, progress: 0, messages: 0 });
  }
  const point = (ms: number) => series.get(dayKey(ms));

  // Lotes: leads asignados por creador y mapa lote -> creador para el embudo.
  const batchOwner = new Map<string, string>();
  for (const batch of input.batches) {
    if (!batch.createdBy) continue;
    batchOwner.set(batch.id, batch.createdBy);
    const count = Math.max(0, finite(batch.resultCount));
    for (const acc of [accOf(batch.createdBy), team]) {
      acc.totals.leads += count;
      acc.totals.batches += 1;
    }
    const day = point(time(batch.createdAt));
    if (day) day.leads += count;
  }

  // Estado actual de los leads de cada lote.
  const leadCreated = new Map<string, number>();
  for (const lead of input.leads) {
    const owner = batchOwner.get(lead.batch);
    const created = time(lead.createdAt);
    if (Number.isFinite(created)) leadCreated.set(lead.id, created);
    const status = lead.status in STAGE_RANK || lead.status === "lost" ? lead.status : "not_contacted";
    team.totals.statuses[status as keyof StatusCounts] += 1;
    if (owner) accOf(owner).totals.statuses[status as keyof StatusCounts] += 1;
  }

  // Eventos en orden cronológico: la primera vez que un lead pasa a "contacted" y su primera respuesta posterior.
  const events = [...input.events].sort((a, b) => time(a.created) - time(b.created));
  const firstContactAt = new Map<string, { at: number; actor: string }>();
  const replied = new Set<string>();
  for (const event of events) {
    const at = time(event.created);
    if (!event.actor || !Number.isFinite(at) || at < fromMs || at > nowMs || !WORK_SET.has(event.action)) continue;
    const mine = accOf(event.actor);
    const day = point(at);
    for (const acc of [mine, team]) {
      acc.totals.activity += 1;
      if (SEARCH_SET.has(event.action)) acc.totals.searches += 1;
    }
    if (day) day.activity += 1;
    const meta = event.meta ?? {};

    if (event.action === "lead_contact_note") {
      for (const acc of [mine, team]) acc.totals[text(meta.channel) === "phone" ? "calls" : "notes"] += 1;
    } else if (event.action === "message_sent_whatsapp" || event.action === "message_sent_email") {
      const count = countOf(meta);
      for (const acc of [mine, team]) acc.totals[event.action === "message_sent_whatsapp" ? "whatsapp" : "emails"] += count;
      if (day) day.messages += count;
    } else if (event.action === "message_scheduled" && !meta.cancelled && !meta.rescheduled) {
      for (const acc of [mine, team]) acc.totals.scheduled += countOf(meta);
    } else if (event.action === "lead_status_change") {
      const from = text(meta.from) || "not_contacted";
      const to = text(meta.to);
      for (const acc of [mine, team]) acc.totals.statusChanges += 1;
      if ((STAGE_ENTRY_KEYS as readonly string[]).includes(to)) {
        for (const acc of [mine, team]) acc.totals.stageEntries[to as StageEntryKey] += 1;
      }
      const advance = to in STAGE_RANK && from in STAGE_RANK ? STAGE_RANK[to] - STAGE_RANK[from] : 0;
      if (advance > 0) {
        for (const acc of [mine, team]) acc.totals.progress += advance;
        if (day) day.progress += advance;
      }
      if (REPLY_SET.has(to) && event.targetId) {
        mine.answeredLeads.add(event.targetId);
        team.answeredLeads.add(event.targetId);
        if (!replied.has(event.targetId)) {
          replied.add(event.targetId);
          if (day) day.answered += 1;
          const contact = firstContactAt.get(event.targetId);
          if (contact && at >= contact.at) {
            const hours = (at - contact.at) / 3_600_000;
            accOf(contact.actor).reply.push(hours);
            team.reply.push(hours);
          }
        }
      }
      if (to === "contacted" && event.targetId && !firstContactAt.has(event.targetId)) {
        firstContactAt.set(event.targetId, { at, actor: event.actor });
        const created = leadCreated.get(event.targetId);
        if (created !== undefined && at >= created) {
          const hours = (at - created) / 3_600_000;
          mine.firstContact.push(hours);
          team.firstContact.push(hours);
        }
      }
    }
  }

  const memberRows: SellerMetrics[] = [];
  const known = new Set<string>();
  for (const member of members) {
    known.add(member.userId);
    memberRows.push({ userId: member.userId, name: member.name, email: member.email, role: member.role, ...finish(accOf(member.userId)) });
  }
  // Quien actuó o creó lotes pero ya no figura en el equipo.
  for (const [userId, acc] of accs) {
    if (!known.has(userId)) memberRows.push({ userId, name: "", email: "", role: "", ...finish(acc) });
  }

  const label = (row: SellerMetrics) => row.name || row.email;
  const rankingOf = (key: RankingKey) => rankTop(memberRows.map((row) => ({ userId: row.userId, name: label(row), value: row[key] })));
  return {
    team: finish(team),
    members: memberRows,
    series: [...series.values()],
    rankings: { leads: rankingOf("leads"), activity: rankingOf("activity"), answered: rankingOf("answered"), progress: rankingOf("progress") },
  };
}
