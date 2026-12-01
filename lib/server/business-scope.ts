import { ownerBusinessId, scopeFilters, userOnlyFilters, type Owner, type ScopeFilters } from "@/lib/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";

export * from "@/lib/business-scope";

// ponytail: estado de la migración 1796300000 por instancia; se confirma una vez ("listo" para siempre) o se reintenta cada 30 s.
let columnReady = false;
let columnCheckedAt = 0;
const RECHECK_MS = 30_000;

async function businessColumnReady(): Promise<boolean> {
  if (columnReady) return true;
  if (Date.now() - columnCheckedAt < RECHECK_MS) return false;
  columnCheckedAt = Date.now();
  try {
    await pocketBaseFetch(`/api/collections/lead_batches/records?${new URLSearchParams({ filter: `business = ""`, perPage: "1", skipTotal: "1", fields: "id" })}`);
    columnReady = true;
  } catch (error) {
    if (!(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
  }
  return columnReady;
}

/**
 * Corre `run` con los filtros de pertenencia del owner. Mientras la migración de negocios no esté aplicada, PocketBase responde 400
 * a cualquier filtro por `business`: solo entonces se reintenta con el filtro por usuario (comportamiento previo), igual que withArchiveFilter.
 */
export async function withScope<T>(owner: Owner, run: (filters: ScopeFilters) => Promise<T>): Promise<T> {
  if (ownerBusinessId(owner) === undefined) return run(scopeFilters(owner));
  try {
    return await run(scopeFilters(owner));
  } catch (error) {
    if (!(error instanceof PocketBaseRequestError) || error.status !== 400 || (await businessColumnReady())) throw error;
    return run(userOnlyFilters(owner));
  }
}
