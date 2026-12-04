import { businessLimitForPlan } from "@/lib/plans";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { listOwnedBusinesses } from "@/lib/server/workspace/repository";

export type BusinessQuota = { limit: number | null; used: number; canCreate: boolean; hasPaidPlan: boolean };

/**
 * Tope de negocios propios según el plan (lib/plans.ts). Rol owner de la plataforma = sin tope.
 * Cuentas ya por encima del tope: no se borra nada, solo se bloquea crear más.
 */
export async function getBusinessQuota(userId: string): Promise<BusinessQuota> {
  const filter = encodeURIComponent(`user = "${userId}" && status = "authorized"`);
  const [account, subscriptions, owned] = await Promise.all([
    pocketBaseFetch<{ role?: unknown }>(`/api/collections/users/records/${encodeURIComponent(userId)}?fields=role`),
    pocketBaseFetch<{ items: { plan_id?: string }[] }>(`/api/collections/subscriptions/records?perPage=1&skipTotal=1&sort=-created&fields=plan_id&filter=${filter}`),
    listOwnedBusinesses(userId),
  ]);
  const subscription = subscriptions.items[0];
  const limit = account.role === "owner" ? Infinity : businessLimitForPlan(subscription ? (subscription.plan_id ?? "") : null);
  return { limit: Number.isFinite(limit) ? limit : null, used: owned.length, canCreate: owned.length < limit, hasPaidPlan: account.role === "owner" || Boolean(subscription) };
}
