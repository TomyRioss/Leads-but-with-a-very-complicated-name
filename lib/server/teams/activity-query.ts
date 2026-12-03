import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { listMembers } from "@/lib/server/teams/service";
import { ACTIVITY_PAGE_SIZE, summarizeRows, type ActivityFilters, type ActivityItem, type MemberSummary } from "@/lib/server/teams/activity-summary";

// Lectura de team_activity del negocio activo para /api/teams/activity (lista paginada + resumen por miembro) y su export CSV.

const quote = (value: string) => JSON.stringify(value);
const pbDate = (iso: string) => iso.replace("T", " ");
const AGGREGATE_PAGE = 500;
const AGGREGATE_MAX_PAGES = 20; // 10.000 filas por consulta: tope contra rangos enormes
const EXPORT_MAX_ROWS = 5_000;

type ActivityRow = {
  id: string;
  actor?: string;
  role?: string;
  action?: string;
  target_type?: string;
  target_id?: string;
  credits?: number;
  meta?: unknown;
  created?: string;
  expand?: { actor?: { id?: string; name?: string; email?: string } };
};

const baseFilter = (scope: BusinessScope, filters: ActivityFilters) =>
  `business = ${quote(scope.businessId)} && created >= ${quote(pbDate(filters.from))} && created <= ${quote(pbDate(filters.to))}`;
const listFilter = (scope: BusinessScope, filters: ActivityFilters) =>
  `${baseFilter(scope, filters)}${filters.member ? ` && actor = ${quote(filters.member)}` : ""}${filters.action ? ` && action = ${quote(filters.action)}` : ""}`;

const isoDate = (value: unknown) => (typeof value === "string" ? value.replace(" ", "T") : "");
const metaOf = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

function toItem(row: ActivityRow): ActivityItem {
  return {
    id: row.id,
    actor: { id: row.actor ?? "", name: row.expand?.actor?.name ?? "", email: row.expand?.actor?.email ?? "", role: row.role ?? "" },
    action: row.action ?? "",
    targetType: row.target_type ?? "",
    targetId: row.target_id ?? "",
    credits: typeof row.credits === "number" && Number.isFinite(row.credits) ? row.credits : 0,
    meta: metaOf(row.meta),
    created: isoDate(row.created),
  };
}

const ITEM_FIELDS = "id,actor,role,action,target_type,target_id,credits,meta,created,expand.actor.id,expand.actor.name,expand.actor.email";

async function safeList<T>(path: string): Promise<{ items: T[]; totalItems?: number } | null> {
  try {
    return await pocketBaseFetch<{ items: T[]; totalItems?: number }>(path);
  } catch (error) {
    // Colección ausente (migración sin aplicar): actividad vacía, no error.
    if (error instanceof PocketBaseRequestError && error.status === 404) return null;
    throw error;
  }
}

/** Página de actividad (50 por página, más reciente primero). */
export async function listActivity(scope: BusinessScope, filters: ActivityFilters): Promise<{ items: ActivityItem[]; page: number; totalPages: number }> {
  const params = new URLSearchParams({ filter: listFilter(scope, filters), sort: "-created", perPage: String(ACTIVITY_PAGE_SIZE), page: String(filters.page), expand: "actor", fields: ITEM_FIELDS });
  const list = await safeList<ActivityRow>(`/api/collections/team_activity/records?${params}`);
  if (!list) return { items: [], page: filters.page, totalPages: 1 };
  const total = typeof list.totalItems === "number" && list.totalItems >= 0 ? list.totalItems : list.items.length;
  return { items: list.items.map(toItem), page: filters.page, totalPages: Math.max(1, Math.ceil(total / ACTIVITY_PAGE_SIZE)) };
}

export type MemberActivitySummary = MemberSummary & { name: string; email: string; role: string };

/** Resumen por miembro del rango (sin los filtros de miembro ni acción, para ver a todo el equipo); incluye miembros sin actividad. */
export async function summarizeActivity(scope: BusinessScope, filters: ActivityFilters): Promise<MemberActivitySummary[]> {
  const members = await listMembers(scope);
  const rows: { actor: string; action: string; credits: number; created: string; leads: number }[] = [];
  for (let page = 1; page <= AGGREGATE_MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ filter: baseFilter(scope, filters), sort: "created", perPage: String(AGGREGATE_PAGE), page: String(page), skipTotal: "1", fields: "actor,action,credits,created,meta" });
    const list = await safeList<ActivityRow>(`/api/collections/team_activity/records?${params}`);
    if (!list) break;
    for (const row of list.items) {
      const leads = Number(metaOf(row.meta).leads);
      rows.push({ actor: row.actor ?? "", action: row.action ?? "", credits: typeof row.credits === "number" ? row.credits : 0, created: isoDate(row.created), leads: Number.isFinite(leads) ? leads : 0 });
    }
    if (list.items.length < AGGREGATE_PAGE) break;
  }
  const summaries = summarizeRows(rows, members.map((member) => member.userId));
  // Quienes actuaron pero ya no figuran en el equipo: se completan sus datos desde users.
  const known = new Map(members.map((member) => [member.userId, member]));
  const missing = summaries.filter((entry) => entry.userId && !known.has(entry.userId)).map((entry) => entry.userId);
  const extra = new Map<string, { name: string; email: string }>();
  if (missing.length) {
    const params = new URLSearchParams({ filter: missing.map((id) => `id = ${quote(id)}`).join(" || "), perPage: String(missing.length), skipTotal: "1", fields: "id,name,email" });
    const users = await pocketBaseFetch<{ items: { id: string; name?: string; email?: string }[] }>(`/api/collections/users/records?${params}`).catch(() => ({ items: [] as { id: string; name?: string; email?: string }[] }));
    for (const user of users.items) extra.set(user.id, { name: user.name ?? "", email: user.email ?? "" });
  }
  return summaries.map((entry) => {
    const member = known.get(entry.userId);
    return { ...entry, name: member?.name ?? extra.get(entry.userId)?.name ?? "", email: member?.email ?? extra.get(entry.userId)?.email ?? "", role: member?.role ?? "" };
  });
}

/** Filas para el CSV (mismos filtros que la lista, hasta EXPORT_MAX_ROWS, más recientes primero). */
export async function exportActivity(scope: BusinessScope, filters: ActivityFilters): Promise<ActivityItem[]> {
  const items: ActivityItem[] = [];
  for (let page = 1; items.length < EXPORT_MAX_ROWS; page += 1) {
    const params = new URLSearchParams({ filter: listFilter(scope, filters), sort: "-created", perPage: String(AGGREGATE_PAGE), page: String(page), skipTotal: "1", expand: "actor", fields: ITEM_FIELDS });
    const list = await safeList<ActivityRow>(`/api/collections/team_activity/records?${params}`);
    if (!list) break;
    items.push(...list.items.map(toItem));
    if (list.items.length < AGGREGATE_PAGE) break;
  }
  return items.slice(0, EXPORT_MAX_ROWS);
}
