import { WEEKLY_RANKS } from "@/lib/lead-suite-weekly-rank";
import { toPbDate } from "@/lib/lead-suite";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";

// Distribución semanal de rangos: solo conteos por rango, nunca datos de otros usuarios.
// Colección lead_suite_week_ranks (week_start único, counts json de 7 números, total) y lead_suite_reports.week_rank (1..7, 0 = sin rango).
const COLLECTION = "lead_suite_week_ranks";
type Page<T> = { items: T[]; totalItems?: number };

const quote = (value: string) => JSON.stringify(value);
const listPath = (collection: string, params: Record<string, string>) => `/api/collections/${collection}/records?${new URLSearchParams(params).toString()}`;
const weekValue = (weekStart: string) => toPbDate(new Date(`${weekStart.slice(0, 10)}T00:00:00.000Z`));

/** Falta la colección o el campo (migración sin aplicar): se trata como "sin datos" en vez de romper el cron o el tab. */
const isMissingSchema = (error: unknown) => error instanceof PocketBaseRequestError && (error.status === 404 || error.status === 400);

/**
 * Cuenta los reportes de la semana por rango (7 conteos en paralelo) y guarda el agregado. Idempotente.
 * Cada fila de lead_suite_reports es un (usuario, negocio, semana): un usuario con dos negocios aporta dos entradas, una por negocio.
 */
export async function saveWeekDistribution(weekStart: string): Promise<number[] | null> {
  const week = weekValue(weekStart);
  try {
    const counts = await Promise.all(WEEKLY_RANKS.map(async (_, index) => {
      const page = await pocketBaseFetch<Page<{ id: string }>>(listPath("lead_suite_reports", {
        filter: `week_start = ${quote(week)} && week_rank = ${index + 1}`,
        perPage: "1",
        fields: "id",
      }));
      return page.totalItems ?? 0;
    }));
    const body = JSON.stringify({ week_start: week, counts, total: counts.reduce((sum, count) => sum + count, 0) });
    const existing = await pocketBaseFetch<Page<{ id: string }>>(listPath(COLLECTION, { filter: `week_start = ${quote(week)}`, perPage: "1", skipTotal: "1", fields: "id" }));
    const id = existing.items[0]?.id;
    await pocketBaseFetch(id ? `/api/collections/${COLLECTION}/records/${encodeURIComponent(id)}` : `/api/collections/${COLLECTION}/records`, { method: id ? "PATCH" : "POST", body });
    return counts;
  } catch (error) {
    if (!isMissingSchema(error)) throw error;
    console.error("Lead Suite week ranks unavailable:", error instanceof PocketBaseRequestError ? error.operation : "unknown");
    return null;
  }
}

/** Conteo por rango (en el orden de WEEKLY_RANKS) de la semana, o null si todavía no se calculó. */
export async function getWeekDistribution(weekStart: string): Promise<number[] | null> {
  try {
    const result = await pocketBaseFetch<Page<{ counts?: unknown }>>(listPath(COLLECTION, { filter: `week_start = ${quote(weekValue(weekStart))}`, perPage: "1", skipTotal: "1", fields: "counts" }));
    const counts = result.items[0]?.counts;
    if (!Array.isArray(counts) || counts.length !== WEEKLY_RANKS.length) return null;
    return counts.map((count) => (typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0));
  } catch (error) {
    if (!isMissingSchema(error)) throw error;
    return null;
  }
}

/**
 * Otras entradas del MISMO usuario (sus demás negocios) con el mismo rango esa semana: no son "otros usuarios",
 * así que `sameRank` las descuenta además de la propia. 0 si la migración de negocios no está aplicada.
 */
export async function countOwnOtherEntries(userId: string, businessId: string, weekStart: string, rankIndex: number): Promise<number> {
  try {
    const page = await pocketBaseFetch<Page<{ id: string }>>(listPath("lead_suite_reports", {
      filter: `user = ${quote(userId)} && week_start = ${quote(weekValue(weekStart))} && week_rank = ${rankIndex + 1} && business != ${quote(businessId)}`,
      perPage: "1",
      fields: "id",
    }));
    return page.totalItems ?? 0;
  } catch (error) {
    if (!isMissingSchema(error)) throw error;
    return 0;
  }
}
