import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { recordSpend, setSpendAmount, spentThisMonth, type SpendContext } from "@/lib/server/teams/spend";
import { capAllows } from "@/lib/teams";

export const CREDITS_PER_LEAD = 2;
// El análisis de dolores es gratis: no se reservan ni cobran créditos.
export const CREDITS_PER_PAIN_ANALYSIS = 0;
const staleLockMilliseconds = 15 * 60 * 1000;
// credit_locks puede no tener `created` (colecciones anteriores a la migración credit_locks_created): se recuerda
// cuándo esta instancia vio por primera vez cada lock sin fecha, para que uno huérfano igual venza.
const undatedLocksSeen = new Map<string, number>();
const MAX_UNDATED_SEEN = 500;

function lockAgeMilliseconds(lock: CreditLockRecord, now: number) {
  const createdAt = Date.parse((lock.created || "").replace(" ", "T"));
  if (Number.isFinite(createdAt) && createdAt > 0) {
    undatedLocksSeen.delete(lock.id);
    return now - createdAt;
  }
  const seen = undatedLocksSeen.get(lock.id);
  if (seen === undefined) {
    if (undatedLocksSeen.size >= MAX_UNDATED_SEEN) undatedLocksSeen.delete(undatedLocksSeen.keys().next().value!);
    undatedLocksSeen.set(lock.id, now);
    return 0;
  }
  return now - seen;
}

const LOW_CREDITS_THRESHOLD = 15;

type CreditUserRecord = { id: string; credits?: number; email?: string; name?: string; phone?: string };
type CreditLockRecord = { id: string; created?: string };

export class InsufficientCreditsError extends Error {
  // Plain fields (no parameter properties) so the file runs under node --experimental-strip-types.
  readonly available: number;
  readonly required: number;
  constructor(available: number, required: number) {
    super(`Insufficient credits: ${required} required, ${available} available.`);
    this.available = available;
    this.required = required;
    this.name = "InsufficientCreditsError";
  }
}

/** El miembro del equipo llegó a su tope mensual de créditos (409 member_cap_exceeded). */
export class MemberCapExceededError extends Error {
  readonly cap: number;
  readonly spent: number;
  readonly required: number;
  constructor(cap: number, spent: number, required: number) {
    super("Monthly credit cap reached for this member.");
    this.cap = cap;
    this.spent = spent;
    this.required = required;
    this.name = "MemberCapExceededError";
  }
}

/**
 * Quién gasta y dónde: `userId` de las funciones de abajo es SIEMPRE el pagador (dueño del negocio); el contexto agrega
 * el negocio y el actor (miembro que usa los créditos) para el tope mensual y el registro credit_spend. Sin contexto = sin registro ni tope.
 */
export type CreditContext = SpendContext & { reason?: string };

export class CreditOperationBusyError extends Error {
  constructor() {
    super("A credit operation is already in progress for this account.");
    this.name = "CreditOperationBusyError";
  }
}

async function findUserLock(userId: string) {
  const filter = encodeURIComponent(`user = "${userId}"`);
  const response = await pocketBaseFetch<{ items: CreditLockRecord[] }>(
    `/api/collections/credit_locks/records?perPage=1&filter=${filter}`,
  );
  return response.items[0] || null;
}

async function acquireLock(userId: string) {
  const create = () => pocketBaseFetch<CreditLockRecord>("/api/collections/credit_locks/records", {
    method: "POST",
    body: JSON.stringify({ user: userId }),
  });

  try {
    return await create();
  } catch {
    const existing = await findUserLock(userId).catch(() => null);
    if (!existing) throw new Error("Couldn't reserve the credit operation.");
    if (lockAgeMilliseconds(existing, Date.now()) < staleLockMilliseconds) {
      throw new CreditOperationBusyError();
    }
    undatedLocksSeen.delete(existing.id);

    await pocketBaseFetch(`/api/collections/credit_locks/records/${existing.id}`, { method: "DELETE" });
    try {
      return await create();
    } catch {
      throw new CreditOperationBusyError();
    }
  }
}

/** Atomic relative PATCH; returns the stored balance (falls back to `expected` if the response omits it). */
export async function adjustCredits(userId: string, delta: number, expected: number, ctx?: CreditContext) {
  if (delta === 0) return expected;
  // Un reembolso fuera de una reserva (p. ej. leads descartados por un filtro) resta del gasto del actor.
  if (ctx) await recordSpend(ctx, userId, -delta, ctx.reason ?? (delta > 0 ? "refund" : "charge"));
  const record = await pocketBaseFetch<CreditUserRecord>(`/api/collections/users/records/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(delta > 0 ? { "credits+": delta } : { "credits-": -delta }),
  });
  const balance = typeof record?.credits === "number" && Number.isFinite(record.credits) ? record.credits : expected;
  // Aviso al staff solo al cruzar el umbral hacia abajo; un fallo del mail nunca rompe el cobro.
  if (delta < 0 && balance < LOW_CREDITS_THRESHOLD && balance - delta >= LOW_CREDITS_THRESHOLD && record?.email) {
    try {
      const { sendStaffAlert } = await import("@/lib/server/email");
      await sendStaffAlert({ kind: "low-credits", user: { id: userId, email: record.email, name: record.name, phone: record.phone }, credits: balance });
    } catch (error) {
      console.error("Leadta low-credits alert failed:", error instanceof Error ? error.message : "unknown error");
    }
  }
  return balance;
}

export async function reserveCreditAmount(userId: string, requestedCredits: number, ctx?: CreditContext) {
  if (!Number.isFinite(requestedCredits) || requestedCredits < 0) throw new Error("Invalid credit amount.");
  const lock = await acquireLock(userId);
  let credits = 0;
  let settled = false;
  let spendId = "";

  try {
    const user = await pocketBaseFetch<CreditUserRecord>(`/api/collections/users/records/${userId}`);
    credits = typeof user.credits === "number" && Number.isFinite(user.credits) && user.credits >= 0
      ? user.credits
      : 0;
    if (credits < requestedCredits) throw new InsufficientCreditsError(credits, requestedCredits);
    // Tope mensual del miembro, dentro del lock del pagador: dos búsquedas simultáneas del mismo equipo no lo superan.
    if (ctx && requestedCredits > 0 && ctx.monthlyCap && ctx.monthlyCap > 0) {
      // strict: sin la colección credit_spend no se puede verificar el tope, así que no se cobra (falla cerrado).
      const spent = await spentThisMonth(ctx.businessId, ctx.actorId, new Date(), true);
      if (!capAllows(ctx.monthlyCap, spent, requestedCredits)) throw new MemberCapExceededError(ctx.monthlyCap, spent, requestedCredits);
    }

    // Relative writes ("credits-"/"credits+"): lock-free increments landing mid-operation are not overwritten.
    credits = await adjustCredits(userId, -requestedCredits, credits - requestedCredits);
    if (ctx && requestedCredits > 0) {
      spendId = await recordSpend(ctx, userId, requestedCredits, ctx.reason ?? "reserve");
      if (!spendId && ctx.monthlyCap && ctx.monthlyCap > 0) {
        // Sin registro del gasto el tope no puede contarlo: se devuelve la reserva y se rechaza.
        await adjustCredits(userId, requestedCredits, credits + requestedCredits);
        throw new Error("Spend ledger unavailable for a capped member.");
      }
    }
  } catch (error) {
    await pocketBaseFetch(`/api/collections/credit_locks/records/${lock.id}`, { method: "DELETE" }).catch(() => undefined);
    throw error;
  }

  const reservation = {
    get balance() {
      return credits;
    },
    async settle(chargedAmount: number) {
      if (settled) return credits;
      const { refund } = settleCredits(requestedCredits, chargedAmount);
      if (refund > 0) {
        credits = await adjustCredits(userId, refund, credits + refund);
        // Lo que cuenta para el tope es lo cobrado de verdad.
        if (spendId) await setSpendAmount(spendId, requestedCredits - refund);
      }
      settled = true;
      return credits;
    },
    // Unsettled at release = nothing delivered: full refund. The lock is always freed, even if the refund fails.
    async release() {
      try {
        if (!settled) await reservation.settle(0);
      } finally {
        await pocketBaseFetch(`/api/collections/credit_locks/records/${lock.id}`, { method: "DELETE" });
      }
    },
  };
  return reservation;
}

/** Pure split of a reservation: charge what was delivered (clamped to [0, reserved]), refund the rest. */
export function settleCredits(reservedCredits: number, deliveredCredits: number) {
  const charged = Math.min(reservedCredits, Math.max(0, Number.isFinite(deliveredCredits) ? deliveredCredits : 0));
  return { charged, refund: reservedCredits - charged };
}

/** `cost` prices N leads (e.g. featurePricing("lead_search", CREDITS_PER_LEAD).cost); the same one is used to reserve and settle. */
export async function reserveLeadCredits(userId: string, leadCount: number, cost: (leads: number) => number = (leads) => leads * CREDITS_PER_LEAD, ctx?: CreditContext) {
  const reservation = await reserveCreditAmount(userId, cost(leadCount), ctx);
  return {
    get balance() {
      return reservation.balance;
    },
    settle(persistedLeads: number) {
      const chargedLeads = Math.min(leadCount, Math.max(0, Number.isFinite(persistedLeads) ? persistedLeads : 0));
      return reservation.settle(cost(chargedLeads));
    },
    release: reservation.release,
  };
}
