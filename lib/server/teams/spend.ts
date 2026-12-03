import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { monthStartIso } from "@/lib/teams";

// credit_spend: un registro por cobro de créditos hecho dentro de un negocio (actor = quien lo usó, owner = quien paga).
// El tope mensual de un miembro es la suma de sus registros del mes calendario; un reembolso resta (amount negativo o el registro ajustado).

const PAGE = 500;
const quote = (value: string) => JSON.stringify(value);
// PocketBase compara fechas como "YYYY-MM-DD HH:MM:SS.mmmZ".
const pbDate = (iso: string) => iso.replace("T", " ");

export type SpendContext = { businessId: string; actorId: string; monthlyCap?: number };

/** Créditos netos que el actor gastó en el negocio en el mes calendario de `now`. 0 si la colección no existe (migración sin aplicar). */
export async function spentThisMonth(businessId: string, actorId: string, now: Date = new Date(), strict = false): Promise<number> {
  return (await spentThisMonthByUser(businessId, [actorId], now, strict)).get(actorId) ?? 0;
}

/**
 * Gasto del mes de varios actores del negocio con las mismas páginas (sin N+1), sin tope de páginas: el total es exacto.
 * `strict` (lo usa el control del tope): una colección ausente es un error, no "0 gastado".
 */
export async function spentThisMonthByUser(businessId: string, actorIds: string[], now: Date = new Date(), strict = false): Promise<Map<string, number>> {
  const totals = new Map<string, number>(actorIds.map((id) => [id, 0]));
  if (!actorIds.length) return totals;
  const filter = `business = ${quote(businessId)} && created >= ${quote(pbDate(monthStartIso(now)))}${actorIds.length === 1 ? ` && user = ${quote(actorIds[0])}` : ""}`;
  try {
    for (let page = 1; ; page += 1) {
      const params = new URLSearchParams({ filter, fields: "user,amount", perPage: String(PAGE), page: String(page), skipTotal: "1", sort: "created" });
      const list = await pocketBaseFetch<{ items: { user?: string; amount?: number }[] }>(`/api/collections/credit_spend/records?${params}`);
      for (const row of list.items) {
        if (row.user && totals.has(row.user) && typeof row.amount === "number" && Number.isFinite(row.amount)) totals.set(row.user, (totals.get(row.user) ?? 0) + row.amount);
      }
      if (list.items.length < PAGE) break;
    }
  } catch (error) {
    if (!strict && error instanceof PocketBaseRequestError && error.status === 404) return totals;
    throw error;
  }
  return totals;
}

/** Registra un cobro (amount > 0) o un reembolso (amount < 0); devuelve el id ("" si no se pudo: nunca rompe el cobro). */
export async function recordSpend(ctx: SpendContext, ownerId: string, amount: number, reason: string): Promise<string> {
  if (!Number.isFinite(amount) || amount === 0) return "";
  try {
    const row = await pocketBaseFetch<{ id: string }>("/api/collections/credit_spend/records", {
      method: "POST",
      body: JSON.stringify({ business: ctx.businessId, user: ctx.actorId, owner: ownerId, amount, reason: reason.slice(0, 80) }),
    });
    return row.id;
  } catch (error) {
    console.error("Leadta credit_spend record failed:", error instanceof Error ? error.message : "unknown error");
    return "";
  }
}

/** Ajusta el monto de un registro ya creado (lo cobrado de verdad tras el reembolso de una reserva). */
export async function setSpendAmount(id: string, amount: number): Promise<void> {
  if (!id) return;
  try {
    await pocketBaseFetch(`/api/collections/credit_spend/records/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ amount }) });
  } catch (error) {
    console.error("Leadta credit_spend update failed:", error instanceof Error ? error.message : "unknown error");
  }
}
