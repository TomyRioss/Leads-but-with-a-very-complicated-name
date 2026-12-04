import { getPlanLimits } from "@/lib/server/usage-limits";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { listOwnedBusinesses } from "@/lib/server/workspace/repository";

export type BusinessQuota = { limit: number | null; used: number; canCreate: boolean; hasPaidPlan: boolean };

/**
 * Tope de negocios propios según el plan (lib/plans.ts). Rol owner de la plataforma = sin tope.
 * Cuentas ya por encima del tope: no se borra nada, solo se bloquea crear más.
 */
export async function getBusinessQuota(userId: string): Promise<BusinessQuota> {
  const [account, entitlements, owned] = await Promise.all([
    pocketBaseFetch<{ role?: unknown }>(`/api/collections/users/records/${encodeURIComponent(userId)}?fields=role`),
    getPlanLimits(userId),
    listOwnedBusinesses(userId),
  ]);
  const limit = account.role === "owner" ? Infinity : entitlements.maxBusinesses;
  return { limit: Number.isFinite(limit) ? limit : null, used: owned.length, canCreate: owned.length < limit, hasPaidPlan: account.role === "owner" || entitlements.hasPlan };
}
