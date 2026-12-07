import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { addMember, countActiveMembers, findMemberRow, isId, removeNewMember } from "@/lib/server/teams/access";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { getTeamMembersLimit } from "@/lib/server/usage-limits";
import { INVITE_MAIL_DAILY_MAX, inviteExpiresAt, TEAM_MEMBERS_MAX, type InviteRole } from "@/lib/teams";
import { setActiveBusiness } from "@/lib/server/workspace/active";

// Invitaciones de equipo. En la base solo vive el sha256 del token: el token en claro existe únicamente en el link / mail que se entrega al crearlo.
// link = reutilizable (uses++ por aceptación) hasta que vence o se revoca; email = un solo uso y solo para ese email.

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 bytes en base64url
const MAX_PENDING_INVITES = 100;
const quote = (value: string) => JSON.stringify(value);

export const hashInviteToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
export const isInviteToken = (value: unknown): value is string => typeof value === "string" && TOKEN_PATTERN.test(value);

/** PocketBase guarda fechas como "YYYY-MM-DD HH:MM:SS.mmmZ". */
const toPbDate = (iso: string) => iso.replace("T", " ");
const fromPbDate = (value: unknown) => (typeof value === "string" && value ? Date.parse(value.replace(" ", "T")) : NaN);

export type InviteKind = "link" | "email";
export type InviteRecord = { id: string; kind: InviteKind; role: InviteRole; email: string; expiresAt: string; uses: number };

type InviteRow = {
  id: string;
  business?: string;
  role?: string;
  kind?: string;
  email?: string;
  expires_at?: string;
  revoked?: boolean;
  uses?: number;
  max_uses?: number;
  created?: string;
  expand?: { business?: { id?: string; name?: string; user?: string; active?: unknown } };
};

const toRecord = (row: InviteRow): InviteRecord => ({
  id: row.id,
  kind: row.kind === "email" ? "email" : "link",
  role: row.role === "admin" ? "admin" : "seller",
  email: row.email ?? "",
  expiresAt: Number.isFinite(fromPbDate(row.expires_at)) ? new Date(fromPbDate(row.expires_at)).toISOString() : "",
  uses: typeof row.uses === "number" && row.uses > 0 ? row.uses : 0,
});

export const inviteUrl = (origin: string, token: string) => `${origin}/teams/join?token=${encodeURIComponent(token)}`;

// ---------- Equipo: crear, listar, revocar ----------

/** Crea la invitación y devuelve el token en claro (única vez). `email` ya validado y en minúsculas para kind "email". */
export async function createInvite(input: { businessId: string; kind: InviteKind; role: InviteRole; email: string; createdBy: string; maxUses?: number }): Promise<{ invite: InviteRecord; token: string }> {
  const token = newToken();
  const row = await pocketBaseFetch<InviteRow>("/api/collections/team_invites/records", {
    method: "POST",
    body: JSON.stringify({
      business: input.businessId,
      role: input.role,
      kind: input.kind,
      email: input.kind === "email" ? input.email : "",
      token_hash: hashInviteToken(token),
      expires_at: toPbDate(inviteExpiresAt()),
      created_by: input.createdBy,
      revoked: false,
      uses: 0,
      ...(input.kind === "link" && input.maxUses && input.maxUses > 0 ? { max_uses: input.maxUses } : {}),
    }),
  });
  return { invite: toRecord(row), token };
}

/** Elimina una invitación recién creada (el mail no salió): nunca queda un link vivo que nadie recibió. */
export async function discardInvite(id: string): Promise<void> {
  await pocketBaseFetch(`/api/collections/team_invites/records/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => undefined);
}

/** Un link con tope de usos (max_uses) se agota al alcanzarlo. */
const exhausted = (row: InviteRow) => row.kind !== "email" && typeof row.max_uses === "number" && row.max_uses > 0 && (row.uses ?? 0) >= row.max_uses;

const isPending = (row: InviteRow, now: number) =>
  row.revoked !== true && fromPbDate(row.expires_at) > now && !exhausted(row) && (row.kind !== "email" || !(typeof row.uses === "number" && row.uses > 0));

/** Invitaciones vigentes (no revocadas, no vencidas, mail sin usar) del negocio. Los links no traen url: el token en claro no se guarda. */
export async function listPendingInvites(businessId: string): Promise<InviteRecord[]> {
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && revoked = false`, sort: "-created", perPage: String(MAX_PENDING_INVITES), skipTotal: "1", fields: "id,role,kind,email,expires_at,revoked,uses,max_uses" });
  try {
    const list = await pocketBaseFetch<{ items: InviteRow[] }>(`/api/collections/team_invites/records?${params}`);
    const now = Date.now();
    return list.items.filter((row) => isPending(row, now)).map(toRecord);
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 404) return [];
    throw error;
  }
}

/** Cantidad de invitaciones vigentes (tope contra abuso). */
export async function countPendingInvites(businessId: string): Promise<number> {
  return (await listPendingInvites(businessId)).length;
}
export const PENDING_INVITES_LIMIT = MAX_PENDING_INVITES;

/** Revoca todas las invitaciones vigentes que creó `userId` en el negocio (al quitar o degradar a quien las hizo). Devuelve cuántas. */
export async function revokeInvitesCreatedBy(businessId: string, userId: string): Promise<number> {
  if (!isId(userId)) return 0;
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && created_by = ${quote(userId)} && revoked = false`, perPage: String(MAX_PENDING_INVITES * 2), skipTotal: "1", fields: "id" });
  let items: { id: string }[];
  try {
    items = (await pocketBaseFetch<{ items: { id: string }[] }>(`/api/collections/team_invites/records?${params}`)).items;
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 404) return 0;
    throw error;
  }
  await Promise.all(items.map((item) => pocketBaseFetch(`/api/collections/team_invites/records/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ revoked: true }) })));
  return items.length;
}

/** Invitaciones por mail del negocio en las últimas 24 h (persistente: cuenta filas de team_invites, no memoria). */
export async function countRecentMailInvites(businessId: string, now: Date = new Date()): Promise<number> {
  const since = toPbDate(new Date(now.getTime() - 86_400_000).toISOString());
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && kind = "email" && created >= ${quote(since)}`, perPage: "1", fields: "id" });
  try {
    const list = await pocketBaseFetch<{ totalItems?: number }>(`/api/collections/team_invites/records?${params}`);
    return typeof list.totalItems === "number" && list.totalItems > 0 ? list.totalItems : 0;
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 404) return 0;
    throw error;
  }
}
export const MAIL_INVITES_DAILY_LIMIT = INVITE_MAIL_DAILY_MAX;

/** Revoca una invitación del negocio; false si no existe o es de otro negocio. */
export async function revokeInvite(businessId: string, id: string): Promise<boolean> {
  if (!isId(id)) return false;
  let row: InviteRow;
  try {
    row = await pocketBaseFetch<InviteRow>(`/api/collections/team_invites/records/${encodeURIComponent(id)}?fields=id,business`);
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 404) return false;
    throw error;
  }
  if (row.business !== businessId) return false;
  await pocketBaseFetch(`/api/collections/team_invites/records/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ revoked: true }) });
  return true;
}

// ---------- Aceptar ----------

type Resolved =
  | { ok: true; row: InviteRow; business: { id: string; name: string; user: string } }
  | { ok: false; code: "invalid_token" | "expired" };

async function resolveInvite(token: string, now = Date.now()): Promise<Resolved> {
  if (!isInviteToken(token)) return { ok: false, code: "invalid_token" };
  const params = new URLSearchParams({
    filter: `token_hash = ${quote(hashInviteToken(token))}`,
    perPage: "1",
    skipTotal: "1",
    expand: "business",
    fields: "id,business,role,kind,email,expires_at,revoked,uses,max_uses,expand.business.id,expand.business.name,expand.business.user,expand.business.active",
  });
  let row: InviteRow | undefined;
  try {
    row = (await pocketBaseFetch<{ items: InviteRow[] }>(`/api/collections/team_invites/records?${params}`)).items[0];
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 404) return { ok: false, code: "invalid_token" };
    throw error;
  }
  const business = row?.expand?.business;
  if (!row || row.revoked === true || !business || business.active === false || typeof business.user !== "string" || typeof business.id !== "string") return { ok: false, code: "invalid_token" };
  // Un mail ya usado no sirve; un link sigue valiendo mientras no venza.
  if (row.kind === "email" && typeof row.uses === "number" && row.uses > 0) return { ok: false, code: "invalid_token" };
  if (exhausted(row)) return { ok: false, code: "invalid_token" };
  if (!(fromPbDate(row.expires_at) > now)) return { ok: false, code: "expired" };
  return { ok: true, row, business: { id: business.id, name: typeof business.name === "string" ? business.name : "", user: business.user } };
}

export type PeekResult =
  | { ok: true; invite: { id: string; businessId: string; businessName: string; role: InviteRole; kind: InviteKind; email: string } }
  | { ok: false; code: "invalid_token" | "expired" };

/** Lee una invitación sin consumirla (pantalla de aceptación y validación previa al registro). */
export async function peekInvite(token: string): Promise<PeekResult> {
  const found = await resolveInvite(token);
  if (!found.ok) return found;
  const record = toRecord(found.row);
  return { ok: true, invite: { id: record.id, businessId: found.business.id, businessName: found.business.name, role: record.role, kind: record.kind, email: record.email } };
}

/** Variante de peek que además informa el negocio aunque la invitación esté vencida (GET /api/teams/join muestra el nombre). */
export async function peekInviteWithBusiness(token: string): Promise<{ code: "invalid_token" | "expired" | "ok"; businessName: string; role: InviteRole; email: string }> {
  if (!isInviteToken(token)) return { code: "invalid_token", businessName: "", role: "seller", email: "" };
  const peeked = await peekInvite(token);
  if (peeked.ok) return { code: "ok", businessName: peeked.invite.businessName, role: peeked.invite.role, email: peeked.invite.email };
  if (peeked.code === "invalid_token") return { code: "invalid_token", businessName: "", role: "seller", email: "" };
  // Vencido: el nombre del negocio sirve para el mensaje; se lee con "ahora" en el pasado remoto para saltar el chequeo de fecha.
  const found = await resolveInvite(token, 0);
  return { code: "expired", businessName: found.ok ? found.business.name : "", role: found.ok ? toRecord(found.row).role : "seller", email: "" };
}

export type AcceptResult =
  | { ok: true; businessId: string; role: InviteRole; ownerUserId: string }
  | { ok: false; code: "invalid_token" | "expired" | "email_mismatch" | "forbidden" | "team_full" };

/**
 * Acepta la invitación para un usuario ya autenticado. Idempotente para quien ya es miembro (no cambia su rol ni gasta el uso).
 * El uso (mail único o link con max_uses) se reclama con un incremento atómico de PocketBase ("uses+") antes del alta; si excede, se revierte. El tope de equipo se recuenta tras el alta.
 */
export async function acceptInvite(token: string, user: { id: string; email: string }): Promise<AcceptResult> {
  const found = await resolveInvite(token);
  if (!found.ok) return found;
  const { row, business } = found;
  const invite = toRecord(row);
  if (invite.kind === "email" && invite.email.trim().toLowerCase() !== user.email.trim().toLowerCase()) return { ok: false, code: "email_mismatch" };
  if (business.user === user.id) return { ok: false, code: "forbidden" };

  const existing = await findMemberRow(user.id, business.id);
  if (existing && existing.active === true && (existing.role === "admin" || existing.role === "seller")) {
    await activate(user.id, business.id);
    return { ok: true, businessId: business.id, role: existing.role, ownerUserId: business.user };
  }
  // Quien fue quitado (fila active = false, oculta en /teams) y vuelve con una invitación nueva: addMember reactiva su misma fila (sin duplicar) con el rol de la invitación, sujeto al tope del equipo.
  const memberLimit = Math.min(TEAM_MEMBERS_MAX, await getTeamMembersLimit(business.user));
  if ((await countActiveMembers(business.id)) >= memberLimit) return { ok: false, code: "team_full" };

  const patch = (data: Record<string, unknown>) => pocketBaseFetch<InviteRow>(`/api/collections/team_invites/records/${encodeURIComponent(row.id)}?fields=id,uses`, { method: "PATCH", body: JSON.stringify(data) });
  const releaseUse = () =>
    patch({ "uses-": 1 }).catch((error) => {
      console.error("Leadta team invite use release failed:", error instanceof Error ? error.message : "unknown error");
    });
  // Reclamo atómico del uso ("uses+" de PocketBase) ANTES de dar de alta: mail = un solo uso; link con max_uses = hasta el tope. Un fallo acá se propaga (no se traga).
  const claimed = await patch({ "uses+": 1 });
  const maxUses = typeof row.max_uses === "number" && row.max_uses > 0 ? row.max_uses : 0;
  const claimOk = invite.kind === "email" ? claimed.uses === 1 : maxUses === 0 || (typeof claimed.uses === "number" && claimed.uses <= maxUses);
  if (!claimOk) {
    await releaseUse();
    return { ok: false, code: "invalid_token" };
  }
  let added = false;
  try {
    added = await addMember(business.id, user.id, invite.role);
    // Tope de equipo atómico: tras el alta se recuenta; si carreras paralelas lo excedieron, se deshace esta alta.
    if (added && (await countActiveMembers(business.id)) > memberLimit) {
      await removeNewMember(business.id, user.id);
      await releaseUse();
      return { ok: false, code: "team_full" };
    }
  } catch (error) {
    await releaseUse();
    throw error;
  }
  if (!added) {
    await releaseUse();
    return { ok: false, code: "forbidden" };
  }
  await patch({ accepted_by: user.id, accepted_at: toPbDate(new Date().toISOString()) }).catch((error) => {
    console.error("Leadta team invite bookkeeping failed:", error instanceof Error ? error.message : "unknown error");
  });
  logTeamActivity(
    { businessId: business.id, actorId: user.id, userId: business.user, ownerUserId: business.user, role: invite.role },
    "member_joined",
    { targetType: "member", targetId: user.id, meta: { role: invite.role, kind: invite.kind } },
  );
  await activate(user.id, business.id);
  return { ok: true, businessId: business.id, role: invite.role, ownerUserId: business.user };
}

/** Deja el negocio como activo del usuario; un fallo acá no deshace la membresía. */
async function activate(userId: string, businessId: string): Promise<void> {
  try {
    await setActiveBusiness(userId, businessId);
  } catch (error) {
    console.error("Leadta team invite activation failed:", error instanceof Error ? error.message : "unknown error");
  }
}
