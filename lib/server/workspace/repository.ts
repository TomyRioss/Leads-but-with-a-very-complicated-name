import "server-only";
import { randomBytes } from "node:crypto";
import type { Lead } from "@/lib/types";
import type { Business, BusinessAnalysis, Proposal, SalesCampaign } from "@/lib/workspace/types";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { withScope } from "@/lib/server/business-scope";
import { ensureOwnerMembership, listMemberships, resolveAccess, scopeForBusiness, type Access } from "@/lib/server/teams/access";
import {
  campaignBatchIds,
  isRecordId,
  quote,
  toBusiness,
  toBusinessAnalysis,
  toProposal,
  toSalesCampaign,
  WORKSPACE_LIMITS,
  type BusinessRow,
  type CampaignRow,
  type ProposalRow,
  type ProposalCounts,
} from "@/lib/server/workspace/mapping";

// Adaptador PocketBase de businesses / sales_campaigns / proposals. Colecciones solo superuser:
// cada lectura y escritura pasa por acá con el filtro user = <id de la sesión>.
type List<T> = { items: T[] };

const records = (collection: string) => `/api/collections/${collection}/records`;
const recordPath = (collection: string, id: string) => `${records(collection)}/${encodeURIComponent(id)}`;
const listPath = (collection: string, params: Record<string, string>) => `${records(collection)}?${new URLSearchParams({ skipTotal: "1", ...params })}`;
const own = (userId: string, extra = "") => `user = ${quote(userId)}${extra ? ` && ${extra}` : ""}`;
const anyOf = (field: string, ids: string[]) => `(${ids.map((id) => `${field} = ${quote(id)}`).join(" || ")})`;
// Filtros OR acotados para no pasar el largo de URL de PocketBase.
const ID_CHUNK = 80;
const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

/** Filtro de pertenencia: el dueño filtra por user; un miembro del equipo ve lo del negocio (sus filas pueden tener user = otro miembro). */
const bizOwn = (access: Access, userId: string, extra: string) => (access.role === "owner" ? own(userId, extra) : extra);

/**
 * Fila propia (user = userId) o, si el usuario es miembro activo del negocio de la fila, la del equipo.
 * `strict` = solo del dueño (borrar un negocio nunca por miembros).
 */
async function findOwn<T extends { id: string }>(collection: string, userId: string, id: string, strict = false): Promise<T | null> {
  if (!isRecordId(id)) return null;
  const list = await pocketBaseFetch<List<T>>(listPath(collection, { filter: own(userId, `id = ${quote(id)}`), perPage: "1" }));
  if (list.items[0] || strict) return list.items[0] ?? null;
  // Miembro: se lee la fila por id y se verifica el acceso a su negocio (resolveAccess comprueba que siga vivo y la membresía activa).
  const row = await pocketBaseFetch<T & { business?: unknown }>(recordPath(collection, id)).catch((error) => {
    if (error instanceof PocketBaseRequestError && error.status === 404) return null;
    throw error;
  });
  if (!row) return null;
  const businessId = collection === "businesses" ? row.id : row.business;
  return isRecordId(businessId) && (await resolveAccess(userId, businessId)) ? row : null;
}

// ---------- Negocios ----------

// Borrado lógico: un negocio con active = false sigue en la base pero el usuario ya no lo ve. Se filtra en memoria (sin filtro PocketBase)
// para no romper si la migración 1796300000 todavía no se aplicó (campo ausente = activo).
const isLive = (row: BusinessRow) => row.active !== false;

/** Solo los negocios de los que el usuario es dueño (borrar, reportes, dedupe de la cuenta). */
export async function listOwnedBusinesses(userId: string): Promise<Business[]> {
  const list = await pocketBaseFetch<List<BusinessRow>>(listPath("businesses", { filter: own(userId), sort: "-created", perPage: String(WORKSPACE_LIMITS.businesses) }));
  return list.items.filter(isLive).map((row) => ({ ...toBusiness(row), role: "owner" as const }));
}

/** Negocios propios y los de equipos donde el usuario es miembro activo (con su rol), del más reciente al más viejo. */
export async function listBusinesses(userId: string): Promise<Business[]> {
  // Solo un 404 (colección de membresías ausente) cuenta como "sin membresías"; un 5xx/red falla la lectura: tragarlo
  // devolvería una lista sin negocios y el próximo GET crearía un negocio fantasma desde el perfil comercial.
  const [owned, memberships] = await Promise.all([listOwnedBusinesses(userId), listMemberships(userId).catch((error) => {
    if (error instanceof PocketBaseRequestError && error.status === 404) return [];
    throw error;
  })]);
  const joined = memberships.filter((membership) => membership.role !== "owner");
  if (!joined.length) return owned;
  const rows = (await Promise.all(chunks(joined.map((membership) => membership.businessId), ID_CHUNK).map((ids) =>
    pocketBaseFetch<List<BusinessRow>>(listPath("businesses", { filter: anyOf("id", ids), perPage: String(ids.length) }))))).flatMap((list) => list.items);
  const roles = new Map(joined.map((membership) => [membership.businessId, membership.role]));
  const member = rows.filter(isLive).map((row) => ({ ...toBusiness(row), role: roles.get(row.id) }));
  return [...owned, ...member].sort((a, b) => b.created.localeCompare(a.created));
}

/** Negocio propio o de un equipo del que el usuario es miembro, y no borrado; null si no existe, es ajeno o está inactivo. */
export async function getBusiness(userId: string, id: string): Promise<Business | null> {
  const row = await findOwn<BusinessRow>("businesses", userId, id);
  return row && isLive(row) ? toBusiness(row) : null;
}

/** Análisis guardado de un negocio propio y vivo: `{ found: false }` si no existe / es de otro; `analysis: null` si todavía no se generó. */
export async function getBusinessAnalysis(userId: string, id: string): Promise<{ found: boolean; analysis: BusinessAnalysis | null }> {
  const row = await findOwn<BusinessRow>("businesses", userId, id);
  if (!row || !isLive(row)) return { found: false, analysis: null };
  return { found: true, analysis: toBusinessAnalysis(row.campaign_analysis) };
}

/**
 * Guarda el análisis en el negocio (solo el campo campaign_analysis). Devuelve false si no persistió: sin la migración 1796400000
 * PocketBase ignora el campo (no falla) y la respuesta no lo trae.
 */
export async function saveBusinessAnalysis(id: string, analysis: BusinessAnalysis): Promise<boolean> {
  const row = await pocketBaseFetch<BusinessRow>(recordPath("businesses", id), { method: "PATCH", body: JSON.stringify({ campaign_analysis: analysis }) });
  return toBusinessAnalysis(row?.campaign_analysis) !== null;
}

/** La colección businesses tiene la columna `active` (migración 1796300000). Sin ella PocketBase descarta `active` en el PATCH: el borrado lógico no persistiría. */
export class SoftDeleteUnavailableError extends Error {
  constructor() { super("businesses.active missing: apply pb_migrations/1796300000"); }
}

/** true si el negocio propio trae `active` booleano (PocketBase siempre devuelve el campo cuando la columna existe). */
export async function businessSoftDeleteReady(userId: string, id: string): Promise<boolean> {
  const row = await findOwn<BusinessRow>("businesses", userId, id, true);
  return typeof row?.active === "boolean";
}

/** Borrado lógico de un negocio propio: active = false, nada se elimina. false si no es del usuario. Lanza SoftDeleteUnavailableError si el cambio no persistió. */
export async function deactivateBusiness(userId: string, id: string): Promise<boolean> {
  if (!(await findOwn<{ id: string }>("businesses", userId, id, true))) return false;
  const row = await pocketBaseFetch<BusinessRow>(recordPath("businesses", id), { method: "PATCH", body: JSON.stringify({ active: false }) });
  if (row?.active !== false) throw new SoftDeleteUnavailableError();
  return true;
}

/** Deshace deactivateBusiness (active = true); lo usa el borrado cuando, al re-contar, el usuario se habría quedado sin negocios. */
export async function reactivateBusiness(userId: string, id: string): Promise<boolean> {
  if (!(await findOwn<{ id: string }>("businesses", userId, id, true))) return false;
  await pocketBaseFetch(recordPath("businesses", id), { method: "PATCH", body: JSON.stringify({ active: true }) });
  return true;
}

/** Crea el negocio de una corrida; si ya existe (índice único landing_run) devuelve el existente. */
export async function createBusinessForRun(record: { user: string; landing_run: string } & Record<string, unknown>): Promise<string> {
  try {
    const id = (await pocketBaseFetch<{ id: string }>(records("businesses"), { method: "POST", body: JSON.stringify({ ...record, active: true }) })).id;
    await ensureOwnerMembership(id, record.user);
    return id;
  } catch (error) {
    if (!(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
    const existing = await findBusinessIdForRun(record.user, record.landing_run);
    if (existing) return existing;
    throw error;
  }
}

/** Id del negocio del usuario creado desde la corrida `runId`, o "". */
export async function findBusinessIdForRun(userId: string, runId: string): Promise<string> {
  const list = await pocketBaseFetch<List<{ id: string }>>(listPath("businesses", { filter: own(userId, `landing_run = ${quote(runId)}`), perPage: "1", fields: "id" }));
  return list.items[0]?.id ?? "";
}

/** Crea un negocio del usuario (onboarding). `user` siempre sale de la sesión, nunca de `fields`. */
export async function createBusiness(userId: string, fields: Record<string, unknown>): Promise<Business> {
  const row = await pocketBaseFetch<BusinessRow>(records("businesses"), { method: "POST", body: JSON.stringify({ ...fields, user: userId, active: true }) });
  await ensureOwnerMembership(row.id, userId);
  return { ...toBusiness(row), role: "owner" };
}

/** PATCH de un negocio solo si es del usuario; null si no existe o es de otro. */
export async function updateBusiness(userId: string, id: string, patch: Record<string, unknown>): Promise<Business | null> {
  const current = await findOwn<BusinessRow>("businesses", userId, id);
  if (!current || !isLive(current)) return null;
  const data = { ...patch };
  delete data.user; // el dueño no cambia nunca
  delete data.active; // solo deactivateBusiness lo cambia
  const row = await pocketBaseFetch<BusinessRow>(recordPath("businesses", id), { method: "PATCH", body: JSON.stringify(data) });
  return toBusiness(row);
}

// ---------- Campañas ----------

/** result_count de cada lote del usuario, en una consulta por cada 80 ids (sin N+1). */
async function batchResultCounts(userId: string, batchIds: string[], access?: Access): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const unique = [...new Set(batchIds)];
  await Promise.all(chunks(unique, ID_CHUNK).map(async (ids) => {
    const list = await pocketBaseFetch<List<{ id: string; result_count?: number }>>(listPath("lead_batches", { filter: access && access.role !== "owner" ? anyOf("id", ids) : own(userId, anyOf("id", ids)), fields: "id,result_count", perPage: String(ids.length) }));
    for (const row of list.items) counts.set(row.id, Math.max(0, Number(row.result_count) || 0));
  }));
  return counts;
}

const PROPOSAL_PAGE = 500; // perPage máx. de PocketBase
const PROPOSAL_MAX_PAGES = 10;

/**
 * Propuestas por campaña del usuario, contadas en memoria (solo el campo campaign, sin N+1): la página 1 trae totalItems
 * y las demás (hasta PROPOSAL_MAX_PAGES) van en paralelo. Más de 5000 propuestas: complete = false (conteo desconocido).
 */
async function proposalCounts(access: Access, userId: string, businessId: string): Promise<ProposalCounts> {
  const page = (n: number) => pocketBaseFetch<List<{ campaign?: string }> & { totalItems?: number }>(listPath("proposals", {
    filter: bizOwn(access, userId, `business = ${quote(businessId)}`), sort: "-created,id", fields: "campaign", perPage: String(PROPOSAL_PAGE), page: String(n), ...(n === 1 ? { skipTotal: "0" } : {}),
  }));
  const first = await page(1);
  // Sin totalItems válido (-1 con skipTotal): se asume completo solo si la página 1 no se llenó.
  const reported = Number(first.totalItems);
  const total = Number.isFinite(reported) && reported >= 0 ? reported : first.items.length < PROPOSAL_PAGE ? first.items.length : Infinity;
  const pages = Number.isFinite(total) ? Math.min(PROPOSAL_MAX_PAGES, Math.ceil(total / PROPOSAL_PAGE)) : 1;
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, index) => page(index + 2)));
  const rows = [first, ...rest].flatMap((list) => list.items);
  const counts = new Map<string, number>();
  for (const row of rows) if (row.campaign) counts.set(row.campaign, (counts.get(row.campaign) ?? 0) + 1);
  return { counts, complete: rows.length >= total };
}

/** Campañas de UN negocio del usuario (el activo o uno validado por el endpoint); nunca todas las de la cuenta. */
export async function listCampaigns(userId: string, businessId: string): Promise<SalesCampaign[]> {
  if (!isRecordId(businessId)) return [];
  const access = await resolveAccess(userId, businessId);
  if (!access) return [];
  const filter = bizOwn(access, userId, `business = ${quote(businessId)}`);
  const proposalsPending = proposalCounts(access, userId, businessId);
  proposalsPending.catch(() => undefined);
  const list = await pocketBaseFetch<List<CampaignRow>>(listPath("sales_campaigns", { filter, sort: "-fit,-created", perPage: String(WORKSPACE_LIMITS.campaigns) }));
  const [counts, proposals] = await Promise.all([batchResultCounts(userId, list.items.flatMap(campaignBatchIds), access), proposalsPending]);
  return list.items.map((row) => toSalesCampaign(row, counts, proposals));
}

// Solo server-side (leads, búsqueda): sin conteo de propuestas (proposalCount null). Null si el negocio de la campaña fue borrado (inactivo).
export async function getCampaign(userId: string, id: string): Promise<SalesCampaign | null> {
  const row = await findOwn<CampaignRow>("sales_campaigns", userId, id);
  if (!row || !(await getBusiness(userId, row.business))) return null;
  const access = await resolveAccess(userId, row.business);
  return toSalesCampaign(row, await batchResultCounts(userId, campaignBatchIds(row), access ?? undefined));
}

export async function createCampaign(record: Record<string, unknown>): Promise<string> {
  return (await pocketBaseFetch<{ id: string }>(records("sales_campaigns"), { method: "POST", body: JSON.stringify(record) })).id;
}

/** Agrega un lote a la campaña (operador "+" de PocketBase: sin leer-y-escribir). */
export async function appendCampaignBatch(campaignId: string, batchId: string): Promise<void> {
  await pocketBaseFetch(recordPath("sales_campaigns", campaignId), { method: "PATCH", body: JSON.stringify({ "batches+": batchId }) });
}

/**
 * Leads de los lotes de la campaña que el usuario puede ver: lotes de su negocio (dueño o miembro con acceso) y, sin leads_all,
 * solo los que creó. Un solo chequeo de lotes (sin N+1) y un acceso por negocio distinto. Tope WORKSPACE_LIMITS.campaignLeads.
 */
export async function listCampaignLeads(userId: string, batchIds: string[]): Promise<Lead[]> {
  const ids = [...new Set(batchIds.filter(isRecordId))];
  if (!ids.length) return [];
  const limit = WORKSPACE_LIMITS.campaignLeads;
  const heads = (await Promise.all(chunks(ids, ID_CHUNK).map((group) =>
    pocketBaseFetch<List<{ id: string; business?: string; user?: string; created_by?: string }>>(listPath("lead_batches", { filter: anyOf("id", group), fields: "id,business,user,created_by", perPage: String(group.length) }))))).flatMap((list) => list.items);
  const accessByBusiness = new Map<string, Promise<Access | null>>();
  const accessOf = (businessId: string) => accessByBusiness.get(businessId) ?? accessByBusiness.set(businessId, resolveAccess(userId, businessId)).get(businessId)!;
  const allowed: string[] = [];
  await Promise.all(heads.map(async (head) => {
    const access = head.business && isRecordId(head.business) ? await accessOf(head.business) : null;
    // Lote sin negocio (anterior a los negocios): solo del propio usuario.
    if (!access) { if (!head.business && head.user === userId) allowed.push(head.id); return; }
    if (access.role === "seller" && head.created_by !== userId) return;
    allowed.push(head.id);
  }));
  if (!allowed.length) return [];
  const pages = await Promise.all(chunks(allowed, ID_CHUNK).map((group) =>
    pocketBaseFetch<List<Lead>>(listPath("leads", { filter: anyOf("batch", group), sort: "-created_at", perPage: String(limit) }))));
  return pages.flatMap((page) => page.items).slice(0, limit);
}

// ---------- Propuestas ----------

export async function listProposals(userId: string, opts: { campaignId?: string; businessId: string }): Promise<Proposal[]> {
  if (!isRecordId(opts.businessId)) return [];
  const access = await resolveAccess(userId, opts.businessId);
  if (!access) return [];
  const extra = [opts.campaignId && `campaign = ${quote(opts.campaignId)}`, `business = ${quote(opts.businessId)}`].filter(Boolean).join(" && ");
  const list = await pocketBaseFetch<List<ProposalRow>>(listPath("proposals", { filter: bizOwn(access, userId, extra), sort: "-created", perPage: String(WORKSPACE_LIMITS.proposals) }));
  return list.items.map(toProposal);
}

/** Propuesta propia cuyo negocio sigue activo; null si no existe, es de otro o su negocio fue borrado. */
export async function getProposal(userId: string, id: string): Promise<Proposal | null> {
  const row = await findOwn<ProposalRow>("proposals", userId, id);
  return row && (await getBusiness(userId, row.business)) ? toProposal(row) : null;
}

export async function createProposal(record: Record<string, unknown>): Promise<string> {
  return (await pocketBaseFetch<{ id: string }>(records("proposals"), { method: "POST", body: JSON.stringify(record) })).id;
}

/** PATCH de una propuesta ya verificada como propia. */
export async function patchProposal(id: string, data: Record<string, unknown>): Promise<Proposal> {
  return toProposal(await pocketBaseFetch<ProposalRow>(recordPath("proposals", id), { method: "PATCH", body: JSON.stringify(data) }));
}

// Claim de envío en la base. `status` es un select cerrado (draft/sent/failed, sin migraciones nuevas), así que el candado vive en
// `error` (texto, máx. 60): "sending:<epoch ms>:<token>". Mientras esté vivo ninguna instancia vuelve a enviar; sent/failed lo pisan.
// Un claim de un proceso caído deja de bloquear pasado CLAIM_TTL_MS (puede o no haber salido el mensaje: se asume que no).
const CLAIM_PREFIX = "sending:";
const CLAIM_TTL_MS = 60 * 60_000;
export type ProposalClaim = { ok: true; marker: string } | { ok: false; reason: "not_found" | "already_sent" | "busy" };

function claimIsLive(error: string | undefined, now: number): boolean {
  if (!error?.startsWith(CLAIM_PREFIX)) return false;
  const at = Number(error.split(":")[1]);
  return !Number.isFinite(at) || now - at < CLAIM_TTL_MS;
}

const readClaimState = (id: string) =>
  pocketBaseFetch<Pick<ProposalRow, "status" | "error">>(`${recordPath("proposals", id)}?${new URLSearchParams({ fields: "id,status,error" })}`).catch((error) => {
    if (error instanceof PocketBaseRequestError && error.status === 404) return null;
    throw error;
  });

/**
 * Reclama el envío de una propuesta ya verificada como propia: lee el estado previo (debe ser editable y sin claim vivo), escribe el
 * marcador y lo relee; solo quien lo ve intacto envía. PocketBase no tiene PATCH condicional: la ventana entre escribir y releer es de un
 * round-trip (antes era todo el envío y solo dentro de una instancia).
 */
export async function claimProposalSend(id: string, now = Date.now()): Promise<ProposalClaim> {
  const before = await readClaimState(id);
  if (!before) return { ok: false, reason: "not_found" };
  if (before.status !== "draft" && before.status !== "failed") return { ok: false, reason: "already_sent" };
  if (claimIsLive(before.error, now)) return { ok: false, reason: "busy" };
  const marker = `${CLAIM_PREFIX}${now}:${randomBytes(6).toString("hex")}`;
  await pocketBaseFetch(recordPath("proposals", id), { method: "PATCH", body: JSON.stringify({ error: marker }) });
  const after = await readClaimState(id);
  return after?.error === marker && (after.status === "draft" || after.status === "failed") ? { ok: true, marker } : { ok: false, reason: "busy" };
}

/** Suelta el claim propio (el envío no ocurrió): restaura `error` solo si el marcador sigue siendo el nuestro. */
export async function releaseProposalClaim(id: string, marker: string, previousError: string): Promise<void> {
  const current = await readClaimState(id);
  if (current?.error !== marker) return;
  await pocketBaseFetch(recordPath("proposals", id), { method: "PATCH", body: JSON.stringify({ error: previousError }) });
}

/** Email del lead (si es del usuario y, con businessId, de ese negocio), para propuestas Gmail sin destinatario. */
export async function getLeadEmail(userId: string, leadId: string, businessId?: string): Promise<string> {
  if (!isRecordId(leadId)) return "";
  const owner = businessId ? await scopeForBusiness(userId, businessId) : userId;
  if (!owner) return "";
  const list = await withScope(owner, (filters) => pocketBaseFetch<List<{ email?: string }>>(listPath("leads", { filter: `id = ${quote(leadId)} && ${filters.lead}`, fields: "email", perPage: "1" })));
  return list.items[0]?.email?.trim() ?? "";
}

/** El lead es del usuario y pertenece al negocio (lote del negocio). Un lead de otro negocio no se manda con las credenciales de este. */
export async function leadInBusiness(userId: string, leadId: string, businessId: string): Promise<boolean> {
  if (!isRecordId(leadId) || !isRecordId(businessId)) return false;
  const scope = await scopeForBusiness(userId, businessId);
  if (!scope) return false;
  const list = await withScope(scope, (filters) => pocketBaseFetch<List<{ id: string }>>(listPath("leads", { filter: `id = ${quote(leadId)} && ${filters.lead}`, fields: "id", perPage: "1" })));
  return list.items.length > 0;
}
