import "server-only";
import { normalizeAccountChoice, pickSendAccount, type AccountChoice, type SendChannel } from "@/lib/channel-accounts";
import { hasGmail, hasPersonalGmail } from "@/lib/server/google-connections";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { isId } from "@/lib/server/teams/access";
import { isWhatsAppConnected, type OwnWhatsApp, type WhatsAppSessionRef } from "@/lib/server/whatsapp";
import { pickSendNumber } from "@/lib/server/whatsapp-numbers";
import { isTeamRole, type TeamRole } from "@/lib/teams";

// Cuenta de envío (Gmail / WhatsApp) de quien manda: la del negocio o la propia del vendedor. La regla de permisos es pura (lib/channel-accounts.ts);
// acá se leen el toggle del dueño, la elección del miembro y las conexiones, y se valida TODO en el servidor: el cliente nunca decide la cuenta.

const quote = (value: string) => JSON.stringify(value);
const isNotFound = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 404;

/**
 * Cuenta resuelta. Negocio: `userId` = dueño + negocio. Personal: `userId` = el miembro que envía, sin negocio.
 * `payerId` = el dueño del negocio (plan que paga): todo envío, de cuenta propia o del negocio, cuenta en su cupo mensual.
 */
export type SendAccount = {
  userId: string; businessId: string | undefined; personal: boolean; payerId: string;
  /** WhatsApp: sesión del número elegido (whatsapp_numbers). Ausente = la sesión histórica (negocio o propia del vendedor). */
  waSession?: WhatsAppSessionRef;
};
export type SellerChannels = { gmail: boolean; whatsapp: boolean };
export type MemberAccounts = { email: AccountChoice | null; whatsapp: AccountChoice | null };

const SELECTION_FIELD = { email: "gmail_account", whatsapp: "whatsapp_account" } as const;

// ---------- Toggles del dueño (businesses) ----------

/** Si los vendedores pueden usar el Gmail / WhatsApp del negocio. Apagado por defecto; sin los campos (migración sin aplicar) = apagado. */
export async function readSellerChannels(businessId: string): Promise<SellerChannels> {
  if (!isId(businessId)) return { gmail: false, whatsapp: false };
  try {
    const row = await pocketBaseFetch<Record<string, unknown>>(`/api/collections/businesses/records/${encodeURIComponent(businessId)}?fields=sellers_use_gmail,sellers_use_whatsapp`);
    return { gmail: row.sellers_use_gmail === true, whatsapp: row.sellers_use_whatsapp === true };
  } catch (error) {
    if (isNotFound(error)) return { gmail: false, whatsapp: false };
    throw error;
  }
}

export type SellerChannelsPatch = { gmail?: boolean; whatsapp?: boolean };

/** Body de PATCH → cambios válidos (solo booleanos); null si no es objeto, no trae nada o algún valor es inválido. */
export function parseSellerChannelsPatch(raw: unknown): SellerChannelsPatch | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const patch: SellerChannelsPatch = {};
  for (const key of ["gmail", "whatsapp"] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") return null;
    patch[key] = body[key];
  }
  return Object.keys(patch).length ? patch : null;
}

/** Guarda los toggles del negocio (el permiso team_manage lo verifica la ruta). Devuelve el estado resultante. */
export async function writeSellerChannels(businessId: string, patch: SellerChannelsPatch): Promise<SellerChannels> {
  const data: Record<string, boolean> = {};
  if (patch.gmail !== undefined) data.sellers_use_gmail = patch.gmail;
  if (patch.whatsapp !== undefined) data.sellers_use_whatsapp = patch.whatsapp;
  await pocketBaseFetch(`/api/collections/businesses/records/${encodeURIComponent(businessId)}`, { method: "PATCH", body: JSON.stringify(data) });
  return readSellerChannels(businessId);
}

// ---------- Elección del miembro (business_members) ----------

type MemberRow = { id: string; role?: unknown; gmail_account?: unknown; whatsapp_account?: unknown };

async function readMemberRow(userId: string, businessId: string): Promise<MemberRow | null> {
  if (!isId(userId) || !isId(businessId)) return null;
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && user = ${quote(userId)} && active = true`, perPage: "1", skipTotal: "1", fields: "id,role,gmail_account,whatsapp_account" });
  try {
    return (await pocketBaseFetch<{ items: MemberRow[] }>(`/api/collections/business_members/records?${params}`)).items[0] ?? null;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

const selectionsOf = (row: MemberRow | null): MemberAccounts => ({ email: normalizeAccountChoice(row?.gmail_account), whatsapp: normalizeAccountChoice(row?.whatsapp_account) });

/** Cuenta activa elegida por el vendedor en este negocio; null = automático. Solo vendedores guardan elección. */
export async function setMemberAccount(actorId: string, businessId: string, channel: SendChannel, choice: AccountChoice): Promise<{ ok: true; accounts: MemberAccounts } | { ok: false; status: number; code: string }> {
  const row = await readMemberRow(actorId, businessId);
  if (!row || row.role !== "seller") return { ok: false, status: 403, code: "forbidden" };
  // La cuenta del negocio solo se puede elegir si el dueño la habilitó (la conexión se verifica al enviar).
  if (choice === "business") {
    const enabled = await readSellerChannels(businessId);
    if (!enabled[channel === "email" ? "gmail" : "whatsapp"]) return { ok: false, status: 403, code: "business_account_not_allowed" };
  }
  await pocketBaseFetch(`/api/collections/business_members/records/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ [SELECTION_FIELD[channel]]: choice }) });
  return { ok: true, accounts: selectionsOf({ ...row, [SELECTION_FIELD[channel]]: choice }) };
}

// ---------- Conexiones y resolución ----------

const businessConnected = (channel: SendChannel, ownerId: string, businessId: string | undefined) =>
  channel === "email" ? hasGmail(ownerId, businessId) : isWhatsAppConnected(ownerId, businessId);
const ownConnected = (channel: SendChannel, actorId: string, ownerId: string) =>
  channel === "email" ? hasPersonalGmail(actorId) : isWhatsAppConnected(actorId, undefined, ownerId);

export type SendContext = { /** WhatsApp: número elegido para este envío (selector); sin él, el predeterminado del usuario. */ whatsappNumberId?: string; /** Quien envía (el actor del request / quien programó). */ actorId?: string; /** Dueño del negocio (quien paga y tiene las conexiones del negocio). */ ownerId: string; businessId: string | undefined };

export type AccountsState = {
  role: TeamRole | null;
  /** El dueño habilitó el canal del negocio para vendedores. */
  businessEnabled: boolean;
  businessConnected: boolean;
  ownConnected: boolean;
  selection: AccountChoice | null;
  /** Cuenta con la que saldría un envío ahora; null = ninguna. */
  effective: AccountChoice | null;
};

/** Estado de las cuentas de un canal para quien envía: conexiones, habilitación del dueño, elección y cuenta efectiva. */
export async function accountsState(channel: SendChannel, ctx: SendContext): Promise<AccountsState> {
  const { actorId, ownerId, businessId } = ctx;
  const isOwner = !actorId || actorId === ownerId;
  // Un miembro sin negocio de referencia (dato anterior a los negocios) no tiene de qué cuenta colgarse: nunca cae en la del dueño.
  if (!isOwner && (!businessId || !actorId)) return { role: null, businessEnabled: false, businessConnected: false, ownConnected: false, selection: null, effective: null };
  if (isOwner) {
    const connected = await businessConnected(channel, ownerId, businessId);
    return { role: "owner", businessEnabled: true, businessConnected: connected, ownConnected: false, selection: null, effective: connected ? "business" : null };
  }
  const row = await readMemberRow(actorId as string, businessId as string);
  const role = row && isTeamRole(row.role) && row.role !== "owner" ? row.role : null;
  if (!role) return { role: null, businessEnabled: false, businessConnected: false, ownConnected: false, selection: null, effective: null };
  const selection = selectionsOf(row)[channel];
  if (role !== "seller") {
    const connected = await businessConnected(channel, ownerId, businessId);
    return { role, businessEnabled: true, businessConnected: connected, ownConnected: false, selection: null, effective: connected ? "business" : null };
  }
  const enabled = (await readSellerChannels(businessId as string))[channel === "email" ? "gmail" : "whatsapp"];
  // La cuenta del negocio solo se consulta si el dueño la habilitó: apagada no es usable y no hace falta preguntarle al worker / a Google.
  const [business, own] = await Promise.all([enabled ? businessConnected(channel, ownerId, businessId) : Promise.resolve(false), ownConnected(channel, actorId as string, ownerId)]);
  const effective = pickSendAccount({ role, sellersEnabled: enabled, businessConnected: business, ownConnected: own, selection });
  return { role, businessEnabled: enabled, businessConnected: business, ownConnected: own, selection, effective };
}

/**
 * Cuenta con la que `actorId` envía por `channel` en el negocio, o null si no tiene ninguna usable (el caller responde needs_gmail / needs_whatsapp).
 * Dueño y admin: la del negocio. Vendedor: la elegida, y la del negocio SOLO con el toggle del dueño encendido y la cuenta conectada.
 */
export async function resolveSendAccount(channel: SendChannel, ctx: SendContext): Promise<SendAccount | null> {
  if (channel === "whatsapp") {
    const viaNumbers = await resolveWhatsAppNumberAccount(ctx);
    if (viaNumbers !== "legacy") return viaNumbers;
  }
  const state = await accountsState(channel, ctx);
  if (state.effective === "own" && ctx.actorId) return { userId: ctx.actorId, businessId: undefined, personal: true, payerId: ctx.ownerId };
  if (state.effective === "business") return { userId: ctx.ownerId, businessId: ctx.businessId, personal: false, payerId: ctx.ownerId };
  return null;
}

/** Cuenta con la que salió un envío, para guardarla en el contacto (Inbox/Outbox): "own" lleva el miembro dueño de la cuenta. */
export const accountTag = (account: SendAccount): { account: "own" | "business"; sender?: string } => (account.personal ? { account: "own", sender: account.userId } : { account: "business" });

/** Argumento `personal` de las llamadas al worker de WhatsApp: la sesión propia queda en la cuenta (cupo mensual) del dueño; false = la del negocio. */
export const ownWhatsApp = (account: SendAccount): OwnWhatsApp => account.waSession ?? (account.personal ? account.payerId : false);

/**
 * WhatsApp con varios números: el predeterminado del usuario (o el elegido en `ctx.whatsappNumberId`) entre sus personales y los del negocio que su
 * rol puede usar. "legacy" = sin migración o sin negocio de referencia: rige la regla anterior (un número de negocio y uno propio del vendedor).
 */
async function resolveWhatsAppNumberAccount(ctx: SendContext): Promise<SendAccount | null | "legacy"> {
  const { actorId = ctx.ownerId, ownerId, businessId } = ctx;
  if (!businessId || !isId(actorId)) return "legacy";
  let role: TeamRole | null = null;
  let legacySelection: AccountChoice | null = null;
  let sellersUseBusiness = false;
  if (actorId === ownerId) role = "owner";
  else {
    const row = await readMemberRow(actorId, businessId);
    role = row && isTeamRole(row.role) && row.role !== "owner" ? row.role : null;
    if (role === "seller") {
      legacySelection = selectionsOf(row).whatsapp;
      sellersUseBusiness = (await readSellerChannels(businessId)).whatsapp;
    }
  }
  if (!role) return null;
  const picked = await pickSendNumber({ actorId, ownerId, businessId, viewer: { userId: actorId, role, sellersUseBusiness }, legacySelection, numberId: ctx.whatsappNumberId });
  if (picked === "legacy") return "legacy";
  if (!picked) return null;
  const { number, ref } = picked;
  return number.kind === "personal"
    ? { userId: actorId, businessId: undefined, personal: true, payerId: ownerId, waSession: ref }
    : { userId: ownerId, businessId, personal: false, payerId: ownerId, waSession: ref };
}

/** Atajo para los avisos "conectá tu cuenta": hay una cuenta usable para este envío. */
export async function canSendVia(channel: SendChannel, ctx: SendContext): Promise<boolean> {
  return (await resolveSendAccount(channel, ctx)) !== null;
}

/** SendContext de un BusinessScope (userId = dueño, actorId = quien hace el request). */
export const contextOfScope = (scope: { userId: string; actorId?: string; businessId?: string }, businessId?: string): SendContext => ({
  actorId: scope.actorId ?? scope.userId,
  ownerId: scope.userId,
  businessId: businessId ?? (scope.businessId || undefined),
});
