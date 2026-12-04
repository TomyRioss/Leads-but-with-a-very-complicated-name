import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { listMembers } from "@/lib/server/teams/service";
import { WORK_ACTIONS, buildTeamMetrics, type MetricsBatch, type MetricsEvent, type MetricsLead, type MetricsParams, type TeamMetrics } from "@/lib/teams-metrics";

// Métricas de Equipos del negocio activo para /api/teams/metrics. Tres barridos paginados e independientes (eventos, lotes y leads)
// con filtros de rango, negocio y vendedor en la consulta de PocketBase y solo los campos necesarios; se agregan en una sola pasada.
// Nunca una consulta por vendedor. Si una colección o campo todavía no existe (migración sin aplicar: 404/400) la fuente aporta vacío y se informa en `unavailable`.

const PAGE = 500;
/** ponytail: tope por fuente (páginas de 500). Si se alcanza, la respuesta marca `truncated`; habría que pasar a vistas o cursores. */
const EVENT_MAX_PAGES = 40; // 20.000 eventos
const BATCH_MAX_PAGES = 10; // 5.000 lotes
const LEAD_MAX_PAGES = 30; // 15.000 leads
const DAY_MS = 86_400_000;

const quote = (value: string) => JSON.stringify(value);
const pbDate = (ms: number) => quote(new Date(ms).toISOString().replace("T", " "));
const isoDate = (value: unknown) => (typeof value === "string" ? value.replace(" ", "T") : "");
const missing = (error: unknown) => error instanceof PocketBaseRequestError && (error.status === 404 || error.status === 400);

type Source = "team_activity" | "lead_batches" | "leads";
type Scan<T> = { items: T[]; truncated: boolean; unavailable: boolean };

async function scan<T>(collection: string, params: Record<string, string>, maxPages: number): Promise<Scan<T>> {
  const items: T[] = [];
  try {
    for (let page = 1; page <= maxPages; page += 1) {
      const query = new URLSearchParams({ ...params, perPage: String(PAGE), page: String(page), skipTotal: "1" });
      const list = await pocketBaseFetch<{ items: T[] }>(`/api/collections/${collection}/records?${query}`);
      items.push(...list.items);
      if (list.items.length < PAGE) return { items, truncated: false, unavailable: false };
    }
    return { items, truncated: true, unavailable: false };
  } catch (error) {
    if (missing(error)) return { items: [], truncated: false, unavailable: true };
    throw error;
  }
}

type EventRow = { actor?: string; action?: string; target_id?: string; meta?: unknown; created?: string };
type BatchRow = { id: string; created_by?: string; result_count?: number; created_at?: string };
type LeadRow = { id: string; batch?: string; contact_status?: string; created_at?: string };

export type TeamMetricsResult = TeamMetrics & {
  range: number;
  from: string;
  to: string;
  generatedAt: string;
  truncated: boolean;
  unavailable: Source[];
};

/** Métricas del rango (7/30/90 días) del equipo del negocio activo; con `member` solo lo de ese miembro (filtrado en la consulta). */
export async function loadTeamMetrics(scope: BusinessScope, params: MetricsParams, now: Date = new Date()): Promise<TeamMetricsResult> {
  const toMs = now.getTime();
  const fromMs = toMs - params.days * DAY_MS;
  const business = quote(scope.businessId);
  const member = params.member ? quote(params.member) : "";
  const range = (field: string) => `${field} >= ${pbDate(fromMs)} && ${field} <= ${pbDate(toMs)}`;
  const actions = WORK_ACTIONS.map((action) => `action = ${quote(action)}`).join(" || ");

  const [members, events, batches, leads] = await Promise.all([
    listMembers(scope),
    scan<EventRow>("team_activity", {
      filter: `business = ${business} && ${range("created")} && (${actions})${member ? ` && actor = ${member}` : ""}`,
      sort: "created",
      fields: "actor,action,target_id,meta,created",
    }, EVENT_MAX_PAGES),
    scan<BatchRow>("lead_batches", {
      filter: `business = ${business} && ${range("created_at")} && created_by != ""${member ? ` && created_by = ${member}` : ""}`,
      fields: "id,created_by,result_count,created_at",
    }, BATCH_MAX_PAGES),
    scan<LeadRow>("leads", {
      filter: `batch.business = ${business} && ${range("batch.created_at")}${member ? ` && batch.created_by = ${member}` : ""}`,
      fields: "id,batch,contact_status,created_at",
    }, LEAD_MAX_PAGES),
  ]);

  const active = members.filter((row) => row.active && (!params.member || row.userId === params.member));
  const metrics = buildTeamMetrics({
    members: active.map((row) => ({ userId: row.userId, name: row.name, email: row.email, role: row.role })),
    events: events.items.map<MetricsEvent>((row) => ({
      actor: row.actor ?? "",
      action: row.action ?? "",
      targetId: row.target_id ?? "",
      meta: row.meta && typeof row.meta === "object" && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : {},
      created: isoDate(row.created),
    })),
    batches: batches.items.map<MetricsBatch>((row) => ({ id: row.id, createdBy: row.created_by ?? "", resultCount: typeof row.result_count === "number" ? row.result_count : 0, createdAt: isoDate(row.created_at) })),
    leads: leads.items.map<MetricsLead>((row) => ({ id: row.id, batch: row.batch ?? "", status: row.contact_status ?? "", createdAt: isoDate(row.created_at) })),
    now,
    days: params.days,
  });

  // Quienes actuaron pero ya no figuran como miembros activos (quitados): una sola consulta a users para sus nombres.
  const unnamed = metrics.members.filter((row) => !row.name && !row.email).map((row) => row.userId);
  if (unnamed.length) {
    const query = new URLSearchParams({ filter: unnamed.map((id) => `id = ${quote(id)}`).join(" || "), perPage: String(unnamed.length), skipTotal: "1", fields: "id,name,email" });
    const users = await pocketBaseFetch<{ items: { id: string; name?: string; email?: string }[] }>(`/api/collections/users/records?${query}`).catch(() => ({ items: [] as { id: string; name?: string; email?: string }[] }));
    const byId = new Map(users.items.map((user) => [user.id, user]));
    for (const row of metrics.members) {
      const user = byId.get(row.userId);
      if (user && !row.name && !row.email) {
        row.name = user.name ?? "";
        row.email = user.email ?? "";
      }
    }
    for (const list of Object.values(metrics.rankings)) {
      for (const entry of list) if (!entry.name) entry.name = byId.get(entry.userId)?.name || byId.get(entry.userId)?.email || "";
    }
  }

  const sources: [Source, Scan<unknown>][] = [["team_activity", events], ["lead_batches", batches], ["leads", leads]];
  return {
    ...metrics,
    range: params.days,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    generatedAt: new Date().toISOString(),
    truncated: sources.some(([, source]) => source.truncated),
    unavailable: sources.filter(([, source]) => source.unavailable).map(([name]) => name),
  };
}
