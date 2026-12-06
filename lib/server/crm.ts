import "server-only";
import { randomBytes } from "node:crypto";
import { canUnifyCrm, CRM_GENERAL_LIST, CRM_STAGES, crmColumnClause, defaultCrmColumns, parseCrmColumns, readCrmColumns, type CrmColumn, CRM_LISTS_MAX, CRM_MOVE_MAX, CRM_PAGE_SIZE, crmMineClause, readCrmFields, stageToStatus, type CrmBoard, type CrmBoardColumn, type CrmContact, type CrmCustomField, type CrmDetail, type CrmList, type CrmMode, type CrmNote, type CrmPage, type CrmStage } from "@/lib/crm";
import { fromPbDate, isContactStatus, normalizeChannel, normalizeLeadStatus, type LeadContactStatus } from "@/lib/lead-suite";
import { getUserLead, listLeadContacts, withArchiveFilter } from "@/lib/server/lead-suite";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { withScope, scopeActorId, type BusinessScope } from "@/lib/server/business-scope";
import { logTeamActivity } from "@/lib/server/teams/activity";

// Casos de uso del CRM. Los contactos son los leads de Lead Suite: el alcance (negocio activo; el vendedor solo sus lotes) sale de scopeFilters.
// "Mi CRM" agrega solo lo que cargó el actor; el unificado (dueño/admin) es todo el negocio. Nunca se confía en el modo del cliente: se valida acá.

type List<T> = { items: T[]; page: number; totalPages: number; totalItems?: number };
type LeadRow = {
  id: string; name?: string; phone?: string; category?: string; email?: string; website?: string; address?: string;
  contact_status?: string; last_contacted_at?: string; crm_list?: string; crm_column?: string; crm_fields?: unknown; created_at?: string; created?: string; updated?: string;
  expand?: { batch?: { created_by?: string } };
};
type ActivityRow = { lead: string; channel: string; status: string; contacted_at: string };
type ListRow = { id: string; name?: string; created_by?: string; stages?: unknown };
type NoteRow = { id: string; body?: string; author?: string; created: string; expand?: { author?: { name?: string; email?: string } } };
type UserRow = { id: string; name?: string; email?: string };

const quote = (value: string) => JSON.stringify(value);
const listPath = (collection: string, params: Record<string, string>) => `/api/collections/${collection}/records?${new URLSearchParams(params)}`;
const recordPath = (collection: string, id: string) => `/api/collections/${collection}/records/${encodeURIComponent(id)}`;
// "stages" sin la migración 1798100000 no existe: PocketBase ignora el campo pedido en `fields` y responde sin él (= tablero viejo).
const LIST_FIELDS = "id,name,created_by,stages";
/** Registros de contacto leídos por página para resumir la "Actividad" de cada fila. */
const ACTIVITY_SAMPLE = 200;
const LEAD_FIELDS = "id,name,phone,category,contact_status,last_contacted_at,crm_list,crm_column,expand.batch.created_by";
const DETAIL_FIELDS = `${LEAD_FIELDS},email,website,address,crm_fields,created_at,created,updated`;
const NOTES_MAX = 100;
const MOVE_BATCH = 10;

export type CrmAccess = { mode: CrmMode; canUnify: boolean };
export class CrmError extends Error {
  constructor(readonly code: "forbidden" | "not_found" | "invalid" | "limit" | "not_empty", readonly status: 403 | 404 | 400 | 409) { super(code); }
}

/** Modo efectivo: el unificado solo lo pide quien ve todos los leads. */
export function resolveCrmAccess(scope: BusinessScope, requested: CrmMode): CrmAccess {
  const canUnify = canUnifyCrm(scope.role);
  if (requested === "unified" && !canUnify) throw new CrmError("forbidden", 403);
  return { mode: requested, canUnify };
}

const missingCollection = (error: unknown) => error instanceof PocketBaseRequestError && (error.status === 404 || error.status === 400);

/** Listas visibles: del negocio activo; en "Mi CRM" solo las del actor. Sin la migración del CRM aplicada responde vacío. */
export async function listCrmLists(scope: BusinessScope, mode: CrmMode): Promise<CrmList[]> {
  if (!scope.businessId) return [];
  const actor = scopeActorId(scope);
  const filter = [`user = ${quote(scope.userId)}`, `business = ${quote(scope.businessId)}`, ...(mode === "mine" ? [`created_by = ${quote(actor)}`] : [])].join(" && ");
  try {
    const result = await pocketBaseFetch<List<ListRow>>(listPath("crm_lists", { filter, sort: "created", perPage: String(CRM_LISTS_MAX * 5), skipTotal: "1", fields: LIST_FIELDS }));
    return result.items.map((row) => ({ id: row.id, name: row.name ?? "", mine: row.created_by === actor, columns: readCrmColumns(row.stages) }));
  } catch (error) {
    if (missingCollection(error)) return [];
    throw error;
  }
}

async function userNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, CRM_PAGE_SIZE);
  if (!unique.length) return new Map();
  const result = await pocketBaseFetch<List<UserRow>>(listPath("users", { filter: unique.map((id) => `id = ${quote(id)}`).join(" || "), perPage: String(unique.length), skipTotal: "1", fields: "id,name,email" }));
  return new Map(result.items.map((row) => [row.id, row.name?.trim() || row.email || ""]));
}

const toStage = (value: unknown): CrmStage => normalizeLeadStatus(value) as CrmStage;

function toContact(row: LeadRow, activity?: { count: number; channel: string; status: string }, sellers?: Map<string, string>): CrmContact {
  const sellerId = row.expand?.batch?.created_by ?? "";
  return {
    id: row.id,
    name: row.name ?? "",
    phone: row.phone ?? "",
    category: row.category ?? "",
    stage: toStage(row.contact_status),
    columnId: row.crm_column ?? "",
    listId: row.crm_list ?? "",
    lastActivityAt: fromPbDate(row.last_contacted_at),
    lastChannel: activity?.channel ? normalizeChannel(activity.channel) : "",
    lastStatus: activity && isContactStatus(activity.status) ? activity.status : "",
    activityCount: activity?.count ?? 0,
    sellerId,
    sellerName: sellers?.get(sellerId) ?? "",
  };
}

/** Un solo pedido por página: el último registro y la cantidad de registros de cada lead de la página. */
async function summarizeActivity(scope: BusinessScope, leadIds: string[]) {
  const summary = new Map<string, { count: number; channel: string; status: string }>();
  if (!leadIds.length) return summary;
  const rows = await withScope(scope, (f) => pocketBaseFetch<List<ActivityRow>>(listPath("lead_contacts", {
    filter: `${f.contact} && (${leadIds.map((id) => `lead = ${quote(id)}`).join(" || ")})`,
    sort: "-contacted_at",
    perPage: String(ACTIVITY_SAMPLE),
    skipTotal: "1",
    fields: "lead,channel,status,contacted_at",
  })));
  for (const row of rows.items) {
    const current = summary.get(row.lead);
    if (current) current.count += 1;
    else summary.set(row.lead, { count: 1, channel: row.channel, status: row.status });
  }
  return summary;
}

/** Solo lo que no depende de la página: alcance disponible y listas (pestañas). */
export async function getCrmMeta(scope: BusinessScope, mode: CrmMode): Promise<Pick<CrmPage, "mode" | "canUnify" | "lists">> {
  const access = resolveCrmAccess(scope, mode);
  return { ...access, lists: await listCrmLists(scope, access.mode) };
}

export type CrmQuery = { mode: CrmMode; list?: string; stage?: CrmStage; /** Id de columna del tablero (listas con columnas propias). */ column?: string; q?: string; page?: number };

const columnsOf = (lists: CrmList[], list: string | undefined) => (list && list !== CRM_GENERAL_LIST ? lists.find((item) => item.id === list)?.columns ?? null : null);

/**
 * Una página de leads del alcance del actor (modo, lista, etapa, búsqueda). null = la lista pedida todavía no existe (sin la migración del CRM).
 * No valida la lista contra las del actor: quien llama la cruza con `listCrmLists` (se pide en paralelo) antes de usar el resultado.
 */
async function fetchLeadsPage(scope: BusinessScope, mode: CrmMode, query: Omit<CrmQuery, "mode" | "column"> & { clause?: string }): Promise<List<LeadRow> | null> {
  const extra: string[] = [];
  if (mode === "mine") { const clause = crmMineClause(scope); if (clause) extra.push(clause); }
  if (query.clause) extra.push(query.clause);
  if (query.stage) extra.push(`contact_status = ${quote(stageToStatus(query.stage))}`);
  const term = query.q?.trim().slice(0, 120);
  if (term) extra.push(`(name ~ ${quote(term)} || phone ~ ${quote(term)})`);
  const listClause = query.list ? (query.list === CRM_GENERAL_LIST ? `crm_list = ""` : `crm_list = ${quote(query.list)}`) : "";
  const page = Math.min(10_000, Math.max(1, Math.trunc(query.page ?? 1) || 1));

  const run = (withList: boolean) => withScope(scope, (f) => withArchiveFilter(false, (archiveFilter) => pocketBaseFetch<List<LeadRow>>(listPath("leads", {
    filter: [f.lead, ...extra, withList ? listClause : "", archiveFilter].filter(Boolean).join(" && "),
    sort: "name",
    page: String(page),
    perPage: String(CRM_PAGE_SIZE),
    expand: "batch",
    fields: LEAD_FIELDS,
  }))));
  try {
    return await run(true);
  } catch (error) {
    // Sin la migración del CRM (leads.crm_list) PocketBase responde 400 al filtrar por lista: "General" = todos, una lista concreta no existe todavía.
    if (!listClause || !(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
    return query.list === CRM_GENERAL_LIST ? run(false) : null;
  }
}

const listIsUsable = (lists: CrmList[], list: string | undefined) => !list || list === CRM_GENERAL_LIST || lists.some((item) => item.id === list);

/** Contactos del CRM: paginados (por lista, etapa o nombre/teléfono). Las listas y los leads se piden en paralelo. */
export async function listCrmContacts(scope: BusinessScope, query: CrmQuery): Promise<CrmPage> {
  const access = resolveCrmAccess(scope, query.mode);
  if (!scope.businessId) return { ...access, items: [], page: 1, totalPages: 1, totalItems: 0, lists: [] };
  // Con columna propia hay que conocer las columnas del tablero antes de filtrar ("Cargar más" y filtro de la lista); sin ella se piden en paralelo.
  const listsPromise = listCrmLists(scope, access.mode);
  const clause = query.column ? crmColumnClause(columnsOf(await listsPromise, query.list) ?? [], query.column) : undefined;
  const [lists, result] = await Promise.all([listsPromise, query.column && !clause ? null : fetchLeadsPage(scope, access.mode, { ...query, clause: clause ?? undefined })]);
  const empty: CrmPage = { ...access, items: [], page: 1, totalPages: 1, totalItems: 0, lists };
  if (!result || !listIsUsable(lists, query.list)) return empty;
  const ids = result.items.map((row) => row.id);
  const [activity, sellers] = await Promise.all([
    summarizeActivity(scope, ids),
    access.mode === "unified" ? userNames(result.items.map((row) => row.expand?.batch?.created_by ?? "")) : Promise.resolve(new Map<string, string>()),
  ]);
  return {
    ...access,
    items: result.items.map((row) => toContact(row, activity.get(row.id), sellers)),
    page: result.page,
    totalPages: result.totalPages,
    totalItems: result.totalItems ?? result.items.length,
    lists,
  };
}

/**
 * Tablero kanban en un solo caso de uso: listas + la primera página de cada etapa, todo en paralelo (una sesión, un alcance, una consulta de listas).
 * La tarjeta no muestra el resumen de actividad (cantidad/canal), así que no se consulta lead_contacts.
 */
export async function getCrmBoard(scope: BusinessScope, query: Pick<CrmQuery, "mode" | "list" | "q">): Promise<CrmBoard> {
  const access = resolveCrmAccess(scope, query.mode);
  const blank = (): CrmBoardColumn => ({ items: [], page: 1, totalPages: 1, totalItems: 0 });
  const emptyColumns = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, blank()])) as Record<string, CrmBoardColumn>;
  if (!scope.businessId) return { ...access, lists: [], columns: emptyColumns(CRM_STAGES) };
  // Un tablero con columnas propias las define su lista: hay que leerla antes de pedir las columnas. "General" y los tableros viejos usan las 6 etapas, todo en paralelo.
  const listsPromise = listCrmLists(scope, access.mode);
  const custom = Boolean(query.list && query.list !== CRM_GENERAL_LIST);
  const columns = custom ? columnsOf(await listsPromise, query.list) : null;
  const keys: readonly string[] = columns ? columns.map((column) => column.id) : CRM_STAGES;
  const [lists, ...pages] = await Promise.all([
    listsPromise,
    ...(columns ? columns.map((column) => fetchLeadsPage(scope, access.mode, { ...query, clause: crmColumnClause(columns, column.id) ?? undefined })) : CRM_STAGES.map((stage) => fetchLeadsPage(scope, access.mode, { ...query, stage }))),
  ]);
  if (!listIsUsable(lists, query.list)) return { ...access, lists, columns: emptyColumns(keys) };
  const rows = pages.flatMap((page) => page?.items ?? []);
  const sellers = access.mode === "unified" ? await userNames(rows.map((row) => row.expand?.batch?.created_by ?? "")) : new Map<string, string>();
  const result = emptyColumns(keys);
  keys.forEach((key, index) => {
    const page = pages[index];
    if (!page) return;
    result[key] = { items: page.items.map((row) => toContact(row, undefined, sellers)), page: page.page, totalPages: page.totalPages, totalItems: page.totalItems ?? page.items.length };
  });
  return { ...access, lists, columns: result };
}

const NOTE_FIELDS = "id,body,author,created,expand.author.name,expand.author.email";

async function listNotes(scope: BusinessScope, leadId: string): Promise<CrmNote[]> {
  const actor = scopeActorId(scope);
  try {
    const result = await pocketBaseFetch<List<NoteRow>>(listPath("crm_notes", {
      filter: `lead = ${quote(leadId)} && user = ${quote(scope.userId)}`,
      sort: "-created", perPage: String(NOTES_MAX), skipTotal: "1", expand: "author", fields: NOTE_FIELDS,
    }));
    return result.items.map((row) => ({
      id: row.id, body: row.body ?? "", mine: row.author === actor, created: fromPbDate(row.created) ?? row.created,
      authorName: row.expand?.author?.name?.trim() || row.expand?.author?.email || "",
    }));
  } catch (error) {
    if (missingCollection(error)) return [];
    throw error;
  }
}

/** Ficha de un contacto: datos, campos extra, notas y actividad. 404 si el lead no es del alcance del actor. */
export async function getCrmDetail(scope: BusinessScope, leadId: string): Promise<CrmDetail> {
  if (!scope.businessId) throw new CrmError("not_found", 404);
  const [row, notes, history] = await Promise.all([
    withScope(scope, (f) => pocketBaseFetch<List<LeadRow>>(listPath("leads", { filter: `id = ${quote(leadId)} && ${f.lead}`, perPage: "1", skipTotal: "1", expand: "batch", fields: DETAIL_FIELDS }))).then((r) => r.items[0]),
    listNotes(scope, leadId),
    listLeadContacts(scope, { leadId, perPage: 50 }).then((r) => r.items),
  ]);
  if (!row) throw new CrmError("not_found", 404);
  const sellers = canUnifyCrm(scope.role) ? await userNames([row.expand?.batch?.created_by ?? ""]) : undefined;
  const last = history[0];
  const base = toContact(row, last ? { count: history.length, channel: last.channel, status: last.status } : undefined, sellers);
  return {
    contact: {
      ...base,
      email: row.email ?? "", website: row.website ?? "", address: row.address ?? "",
      fields: readCrmFields(row.crm_fields),
      created: fromPbDate(row.created_at) ?? fromPbDate(row.created) ?? "",
      updated: fromPbDate(row.updated) ?? fromPbDate(row.last_contacted_at) ?? "",
    },
    notes,
    activity: history,
    counters: {
      activity: history.length,
      messages: history.filter((item) => item.channel === "whatsapp" || item.channel === "email").length,
      calls: history.filter((item) => item.channel === "phone").length,
      notes: notes.length,
    },
  };
}

async function requireLead(scope: BusinessScope, leadId: string) {
  const lead = await getUserLead(scope, leadId);
  if (!lead || !scope.businessId) throw new CrmError("not_found", 404);
  return lead;
}

/** Columnas del tablero al que pertenece el lead (null = "General" o tablero viejo: etapas fijas). */
async function leadColumns(leadId: string): Promise<CrmColumn[] | null> {
  const row = await pocketBaseFetch<{ expand?: { crm_list?: { stages?: unknown } } }>(`${recordPath("leads", leadId)}?expand=crm_list&fields=crm_list,expand.crm_list.stages`).catch((error) => {
    if (error instanceof PocketBaseRequestError && error.status === 400) return null; // sin la migración del CRM (leads.crm_list)
    throw error;
  });
  return readCrmColumns(row?.expand?.crm_list?.stages);
}

/** Una columna con status cambia contact_status (la misma etapa que ve Lead Suite) y vuelve a la posición por defecto; una propia solo guarda crm_column. */
async function applyColumn(scope: BusinessScope, lead: { id: string; contactStatus: LeadContactStatus }, column: CrmColumn): Promise<void> {
  const body = column.status ? { contact_status: column.status, crm_column: "" } : { crm_column: column.id };
  await pocketBaseFetch(recordPath("leads", lead.id), { method: "PATCH", body: JSON.stringify(body) });
  if (column.status && lead.contactStatus !== column.status) logTeamActivity(scope, "lead_status_change", { targetType: "lead", targetId: lead.id, meta: { from: lead.contactStatus, to: column.status, source: "crm" } });
}

/** Cambia la etapa (= contact_status del lead, la misma que ve Lead Suite). En un tablero con columnas solo vale una etapa que tenga columna ahí. */
export async function setCrmStage(scope: BusinessScope, leadId: string, stage: CrmStage): Promise<LeadContactStatus> {
  const lead = await requireLead(scope, leadId);
  const columns = await leadColumns(lead.id);
  if (columns) {
    const column = columns.find((item) => item.status === stage);
    if (!column) throw new CrmError("invalid", 400);
    await applyColumn(scope, lead, column);
    return stage;
  }
  if (lead.contactStatus !== stage) {
    await pocketBaseFetch(recordPath("leads", lead.id), { method: "PATCH", body: JSON.stringify({ contact_status: stageToStatus(stage) }) });
    logTeamActivity(scope, "lead_status_change", { targetType: "lead", targetId: lead.id, meta: { from: lead.contactStatus, to: stage, source: "crm" } });
  }
  return stage;
}

/** Mueve el contacto a una columna de su tablero (solo tableros con columnas). Una columna propia no toca contact_status. */
export async function setCrmColumn(scope: BusinessScope, leadId: string, columnId: string): Promise<void> {
  const lead = await requireLead(scope, leadId);
  const column = (await leadColumns(lead.id))?.find((item) => item.id === columnId);
  if (!column) throw new CrmError("invalid", 400);
  await applyColumn(scope, lead, column);
}

/** Lista del negocio que el actor puede usar: la suya o, con leads_all, cualquiera. */
async function requireUsableList(scope: BusinessScope, listId: string) {
  const row = await pocketBaseFetch<ListRow & { user?: string; business?: string }>(`${recordPath("crm_lists", listId)}?fields=${LIST_FIELDS},user,business`).catch((error) => {
    if (missingCollection(error)) return null;
    throw error;
  });
  if (!row || row.user !== scope.userId || row.business !== scope.businessId) throw new CrmError("not_found", 404);
  if (!canUnifyCrm(scope.role) && row.created_by !== scopeActorId(scope)) throw new CrmError("not_found", 404);
  return row;
}

/** Cambia la lista del lead y su columna propia (crm_column no vale en otro tablero). Sin la migración 1798100000 el campo no existe: se reintenta solo con la lista. */
async function patchLeadList(leadId: string, target: string): Promise<void> {
  const send = (body: Record<string, string>) => pocketBaseFetch(recordPath("leads", leadId), { method: "PATCH", body: JSON.stringify(body) });
  try {
    await send({ crm_list: target, crm_column: "" });
  } catch (error) {
    if (!(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
    await send({ crm_list: target });
  }
}

/** Mueve un contacto a una lista ("" o "general" = General). */
export async function setCrmList(scope: BusinessScope, leadId: string, listId: string): Promise<string> {
  const lead = await requireLead(scope, leadId);
  const target = listId === CRM_GENERAL_LIST ? "" : listId;
  if (target) await requireUsableList(scope, target);
  await patchLeadList(lead.id, target);
  return target;
}

/** Mueve varios contactos a una lista en un pedido: una consulta con el alcance del actor y los PATCH en tandas acotadas. Devuelve cuántos movió. */
export async function moveCrmContacts(scope: BusinessScope, leadIds: string[], listId: string): Promise<number> {
  if (!scope.businessId) throw new CrmError("not_found", 404);
  const ids = [...new Set(leadIds)].slice(0, CRM_MOVE_MAX);
  const target = listId === CRM_GENERAL_LIST ? "" : listId;
  if (target) await requireUsableList(scope, target);
  const found = await withScope(scope, (f) => pocketBaseFetch<List<{ id: string }>>(listPath("leads", {
    filter: `(${ids.map((id) => `id = ${quote(id)}`).join(" || ")}) && ${f.lead}`,
    perPage: String(ids.length),
    skipTotal: "1",
    fields: "id",
  })));
  if (!found.items.length) throw new CrmError("not_found", 404);
  for (let index = 0; index < found.items.length; index += MOVE_BATCH) {
    await Promise.all(found.items.slice(index, index + MOVE_BATCH).map((row) => patchLeadList(row.id, target)));
  }
  return found.items.length;
}

/** Reemplaza los campos extra del contacto (ya validados con parseCrmFields). */
export async function setCrmFields(scope: BusinessScope, leadId: string, fields: CrmCustomField[]): Promise<CrmCustomField[]> {
  const lead = await requireLead(scope, leadId);
  await pocketBaseFetch(recordPath("leads", lead.id), { method: "PATCH", body: JSON.stringify({ crm_fields: fields }) });
  return fields;
}

export async function createCrmList(scope: BusinessScope, name: string): Promise<CrmList> {
  if (!scope.businessId) throw new CrmError("not_found", 404);
  const actor = scopeActorId(scope);
  const mine = await listCrmLists(scope, "mine");
  if (mine.length >= CRM_LISTS_MAX) throw new CrmError("limit", 409);
  if (mine.some((item) => item.name.toLowerCase() === name.toLowerCase())) throw new CrmError("invalid", 400);
  const create = (extra: Record<string, unknown>) => pocketBaseFetch<ListRow>(`/api/collections/crm_lists/records?fields=${LIST_FIELDS}`, { method: "POST", body: JSON.stringify({ user: scope.userId, business: scope.businessId, created_by: actor, name, ...extra }) });
  // Una lista nueva nace con las 4 columnas por defecto. Sin la migración 1798100000 (crm_lists.stages) el campo se ignora o PocketBase responde 400: se reintenta sin él y queda como tablero viejo.
  const row = await create({ stages: defaultCrmColumns() }).catch((error) => {
    if (!(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
    return create({});
  });
  return { id: row.id, name, mine: true, columns: readCrmColumns(row.stages) };
}

export async function renameCrmList(scope: BusinessScope, listId: string, name: string): Promise<CrmList> {
  const row = await requireUsableList(scope, listId);
  const mine = await listCrmLists(scope, "mine");
  if (mine.some((item) => item.id !== row.id && item.name.toLowerCase() === name.toLowerCase())) throw new CrmError("invalid", 400);
  await pocketBaseFetch(recordPath("crm_lists", row.id), { method: "PATCH", body: JSON.stringify({ name }) });
  return { id: row.id, name, mine: row.created_by === scopeActorId(scope), columns: readCrmColumns(row.stages) };
}

const newColumnId = () => `c${randomBytes(5).toString("hex")}`;

/**
 * Reemplaza las columnas de un tablero con columnas (agregar, renombrar, reordenar, quitar) con las mismas reglas de permiso que renombrar la lista.
 * Una columna que se quita debe estar vacía (409 not_empty): no se mueven contactos solos. Los tableros viejos y "General" son fijos.
 */
export async function setCrmColumns(scope: BusinessScope, listId: string, raw: unknown): Promise<CrmList> {
  const row = await requireUsableList(scope, listId);
  const current = readCrmColumns(row.stages);
  if (!current) throw new CrmError("invalid", 400);
  const next = parseCrmColumns(raw, current, newColumnId);
  if (!next) throw new CrmError("invalid", 400);
  const mode: CrmMode = canUnifyCrm(scope.role) ? "unified" : "mine";
  for (const removed of current.filter((column) => !next.some((item) => item.id === column.id))) {
    const page = await fetchLeadsPage(scope, mode, { list: row.id, page: 1, clause: crmColumnClause(current, removed.id) ?? undefined });
    if ((page?.totalItems ?? page?.items.length ?? 0) > 0) throw new CrmError("not_empty", 409);
  }
  await pocketBaseFetch(recordPath("crm_lists", row.id), { method: "PATCH", body: JSON.stringify({ stages: next }) });
  return { id: row.id, name: row.name ?? "", mine: row.created_by === scopeActorId(scope), columns: next };
}

/** Borra la lista: sus contactos vuelven a "General" (relación sin cascada en la migración). */
export async function deleteCrmList(scope: BusinessScope, listId: string): Promise<void> {
  const row = await requireUsableList(scope, listId);
  await pocketBaseFetch(recordPath("crm_lists", row.id), { method: "DELETE" });
}

export async function addCrmNote(scope: BusinessScope, leadId: string, body: string): Promise<CrmNote> {
  const lead = await requireLead(scope, leadId);
  const actor = scopeActorId(scope);
  const row = await pocketBaseFetch<NoteRow>(`/api/collections/crm_notes/records?expand=author&fields=${NOTE_FIELDS}`, {
    method: "POST",
    body: JSON.stringify({ lead: lead.id, user: scope.userId, business: scope.businessId, author: actor, body }),
  });
  logTeamActivity(scope, "lead_contact_note", { targetType: "lead", targetId: lead.id, meta: { source: "crm_note" } });
  return { id: row.id, body, mine: true, created: fromPbDate(row.created) ?? row.created, authorName: row.expand?.author?.name?.trim() || row.expand?.author?.email || "" };
}

/** Borra una nota: su autor, o quien ve todos los leads. La nota debe colgar de un lead del alcance del actor. */
export async function deleteCrmNote(scope: BusinessScope, noteId: string): Promise<void> {
  const note = await pocketBaseFetch<{ lead?: string; author?: string; user?: string }>(`${recordPath("crm_notes", noteId)}?fields=lead,author,user`).catch((error) => {
    if (missingCollection(error)) return null;
    throw error;
  });
  if (!note?.lead || note.user !== scope.userId) throw new CrmError("not_found", 404);
  await requireLead(scope, note.lead);
  if (note.author !== scopeActorId(scope) && !canUnifyCrm(scope.role)) throw new CrmError("forbidden", 403);
  await pocketBaseFetch(recordPath("crm_notes", noteId), { method: "DELETE" });
}
