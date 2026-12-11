import "server-only";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { isId } from "@/lib/server/teams/access";
import { normalizeShare, type ShareLevel, type SharedSeller } from "@/lib/whatsapp-share";

// Ajuste "qué comparte mi WhatsApp con dueño y administradores" (business_members.whatsapp_share). Se lee FRESCO en cada request (sin caché):
// revocar corta el acceso de inmediato. Sin la migración 1798700000 (campo inexistente) todo queda en "none".

const quote = (value: string) => JSON.stringify(value);
const missing = (error: unknown) => error instanceof PocketBaseRequestError && (error.status === 400 || error.status === 404);

type MemberRow = { id: string; user?: string; role?: unknown; whatsapp_share?: unknown; expand?: { user?: { name?: string; email?: string } } };

async function findSeller(businessId: string, sellerId: string): Promise<MemberRow | null> {
  if (!isId(businessId) || !isId(sellerId)) return null;
  const params = new URLSearchParams({
    filter: `business = ${quote(businessId)} && user = ${quote(sellerId)} && role = "seller" && active = true`,
    perPage: "1", skipTotal: "1", expand: "user", fields: "id,user,role,whatsapp_share,expand.user.name,expand.user.email",
  });
  try {
    return (await pocketBaseFetch<{ items: MemberRow[] }>(`/api/collections/business_members/records?${params}`)).items[0] ?? null;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

const nameOf = (row: MemberRow) => row.expand?.user?.name?.trim() || row.expand?.user?.email?.split("@")[0] || "";

/** Nivel que el vendedor activo del negocio dio a su WhatsApp. "none" si no es vendedor activo, no hay campo o no compartió. */
export async function readSellerShare(businessId: string, sellerId: string): Promise<ShareLevel> {
  const row = await findSeller(businessId, sellerId).catch(() => null);
  return normalizeShare(row?.whatsapp_share);
}

/** Vendedor + su nivel, para autorizar lectura / envío de un dueño o admin. null = no es vendedor activo del negocio. */
export async function readSellerShareInfo(businessId: string, sellerId: string): Promise<{ level: ShareLevel; name: string } | null> {
  const row = await findSeller(businessId, sellerId);
  return row ? { level: normalizeShare(row.whatsapp_share), name: nameOf(row) } : null;
}

/** Vendedores activos que compartieron (chats o manage). Máx. 50 por negocio. */
export async function listSharedSellers(businessId: string): Promise<SharedSeller[]> {
  if (!isId(businessId)) return [];
  const params = new URLSearchParams({
    filter: `business = ${quote(businessId)} && role = "seller" && active = true && (whatsapp_share = "chats" || whatsapp_share = "manage")`,
    perPage: "50", skipTotal: "1", expand: "user", fields: "id,user,role,whatsapp_share,expand.user.name,expand.user.email",
  });
  try {
    const rows = (await pocketBaseFetch<{ items: MemberRow[] }>(`/api/collections/business_members/records?${params}`)).items;
    return rows.flatMap((row) => {
      const level = normalizeShare(row.whatsapp_share);
      return level !== "none" && typeof row.user === "string" && isId(row.user) ? [{ id: row.user, name: nameOf(row), level }] : [];
    });
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

/** El propio vendedor cambia su ajuste. Dueño/admin (u otro miembro) no pueden: nunca se acepta un userId distinto del actor. */
export async function setOwnShare(actorId: string, businessId: string, level: ShareLevel): Promise<{ ok: true; level: ShareLevel } | { ok: false; status: number; code: string }> {
  const row = await findSeller(businessId, actorId);
  if (!row) return { ok: false, status: 403, code: "forbidden" };
  try {
    await pocketBaseFetch(`/api/collections/business_members/records/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ whatsapp_share: level }) });
  } catch (error) {
    if (missing(error)) return { ok: false, status: 503, code: "share_unavailable" };
    throw error;
  }
  return { ok: true, level };
}

/** Nombres de usuarios (para "enviado por"). Máx. 10 ids. */
export async function userNames(ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(isId))].slice(0, 10);
  const names = new Map<string, string>();
  if (!unique.length) return names;
  const params = new URLSearchParams({ filter: unique.map((id) => `id = ${quote(id)}`).join(" || "), perPage: String(unique.length), skipTotal: "1", fields: "id,name,email" });
  const rows = (await pocketBaseFetch<{ items: { id: string; name?: string; email?: string }[] }>(`/api/collections/users/records?${params}`).catch(() => ({ items: [] }))).items;
  for (const row of rows) names.set(row.id, row.name?.trim() || row.email?.split("@")[0] || "");
  return names;
}
