import type { CrmBoard, CrmDetail, CrmPage } from "@/lib/crm";
import { markStale } from "@/lib/client/swr-cache";
import { fetchJson, type Query } from "@/lib/client/use-swr";

// Consultas cacheadas del CRM (lib/client/use-swr.ts: stale-while-revalidate, aislado por usuario y negocio activo, persistido en sessionStorage).
// Clave = negocio + name + params: los params son solo lo que cambia la respuesta (modo, lista, etapa, búsqueda, página).

export type CrmQueryState = { mode: string; list: string; q: string };
export type CrmPageData = CrmPage & { businessId?: string };
export type CrmBoardData = CrmBoard & { businessId?: string };

export const crmUrl = (query: CrmQueryState, extra: Record<string, string>) => {
  const params = new URLSearchParams({ mode: query.mode, ...(query.list ? { list: query.list } : {}), ...(query.q ? { q: query.q } : {}), ...extra });
  return `/api/crm?${params}`;
};

/** `stage` es una etapa (General y tableros viejos) o, con `byColumn`, el id de una columna del tablero. */
export const crmListQuery = (query: CrmQueryState & { stage: string; page: number; byColumn?: boolean }, fallback: string): Query<CrmPageData> => ({
  name: "crm-list",
  params: `${query.mode}|${query.list}|${query.stage}|${query.q}|${query.page}`,
  fetcher: () => fetchJson<CrmPageData>(crmUrl(query, { page: String(query.page), ...(query.stage ? { [query.byColumn ? "column" : "stage"]: query.stage } : {}) }), { validate: (body) => Array.isArray(body.items), fallback }),
});

/** Kanban: la primera página de las seis etapas en un solo pedido (?board=1). */
export const crmBoardQuery = (query: CrmQueryState, fallback: string): Query<CrmBoardData> => ({
  name: "crm-board",
  params: `${query.mode}|${query.list}|${query.q}`,
  fetcher: () => fetchJson<CrmBoardData>(crmUrl(query, { board: "1" }), { validate: (body) => Boolean(body.columns), fallback }),
});

export const crmDetailQuery = (leadId: string, fallback: string): Query<CrmDetail> => ({
  name: "crm-detail",
  params: leadId,
  fetcher: () => fetchJson<CrmDetail>(`/api/crm/${encodeURIComponent(leadId)}`, { validate: (body) => Boolean(body.contact), fallback }),
});

/** Solo las fichas quedan viejas (p. ej. tras una nota): lista y kanban no cambian. */
export function invalidateCrmDetail() {
  markStale((key) => key.split("|")[1] === "crm-detail");
}
