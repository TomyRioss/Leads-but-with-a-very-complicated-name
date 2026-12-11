import {
  computeLeadSuiteMetrics,
  fromPbDate,
  isContactStatus,
  REPLY_STATUSES,
  selectContactedInRange,
  selectRecentReplies,
  normalizeChannel,
  normalizeForMatch,
  normalizeLeadStatus,
  toPbDate,
  weekStartIso,
  type ContactedLead,
  type ContactStatus,
  type LeadContact,
  type LeadContactStatus,
  type LeadMatch,
  type LeadSuiteMetrics,
  type MetricsContactRow,
  type RecordContactInput,
  type WeeklyReport,
} from "@/lib/lead-suite";
import { chunk, parseArchiveIds } from "@/lib/lead-archive";
import { activityFromMetrics, storedRank, weeklyRankIndex } from "@/lib/lead-suite-weekly-rank";
import { PocketBaseRequestError, createLeadRecords, pocketBaseFetch } from "@/lib/server/pocketbase";
import { withScope, ownerUserId, scopeActorId, type BusinessScope, type Owner } from "@/lib/server/business-scope";
import { logTeamActivity } from "@/lib/server/teams/activity";
import type { TeamAction } from "@/lib/teams";
import type { AnalysisDetail } from "@/lib/types";

type List<T> = { items: T[]; page: number; totalPages: number };
type LeadRow = {
  id: string; name?: string; category?: string; phone?: string; website?: string; batch: string;
  contact_status?: string; last_contacted_at?: string;
  registered_in_business?: string;
  expand?: { batch?: { district?: string; province?: string; business?: string }; registered_in_business?: { name?: string } };
};
type ContactRow = {
  id: string; lead: string; channel: string; message?: string; status: string; notes?: string; contacted_at: string; created: string;
  expand?: { lead?: { name?: string } };
};
type ReportRow = { id: string; week_start: string; summary?: string; suggestions?: unknown; metrics?: LeadSuiteMetrics; sent_at?: string };

const quote = (value: string) => JSON.stringify(value);

/** Registra en team_activity lo que hizo el actor del scope. Solo con un scope resuelto (los userId sueltos de workers/cron no son actores). Fire-and-forget. */
function logLead(owner: Owner, action: TeamAction, targetId: string, meta: Record<string, string | number | boolean> = {}, targetType = "lead") {
  if (typeof owner !== "string") logTeamActivity(owner, action, { targetType, targetId, meta });
}
const logStatusChange = (owner: Owner, leadId: string, from: string, to: string) => {
  if (from !== to) logLead(owner, "lead_status_change", leadId, { from, to });
};
/** Datos del negocio (reportes semanales): del dueño y el negocio, para cualquier rol; no se filtran por lotes del actor. */
const businessLevel = (scope: BusinessScope): BusinessScope => ({ userId: scope.userId, businessId: scope.businessId });
/** Respuestas que viajan a la tarjeta "Respuestas recientes" (se paginan en el cliente). */
const RECENT_REPLIES_LIMIT = 50;
const listPath = (collection: string, params: Record<string, string>) => `/api/collections/${collection}/records?${new URLSearchParams(params).toString()}`;
const recordPath = (collection: string, id: string) => `/api/collections/${collection}/records/${encodeURIComponent(id)}`;
const LEAD_FIELDS = "id,name,category,phone,website,batch,contact_status,last_contacted_at,registered_in_business,expand.batch.district,expand.batch.province,expand.batch.business,expand.registered_in_business.name";
/** Relaciones que toLead lee: el lote (ciudad y negocio) y el negocio donde el lead ya estaba registrado. */
const LEAD_EXPAND = "batch,registered_in_business";
const CONTACT_FIELDS = "id,lead,channel,message,status,notes,contacted_at,created,expand.lead.name";
const clampInt = (value: number | undefined, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value!))) : fallback;

function toLead(row: LeadRow): LeadMatch {
  const batch = row.expand?.batch;
  return {
    id: row.id,
    name: row.name ?? "",
    category: row.category ?? "",
    city: batch?.district || batch?.province || "",
    phone: row.phone ?? "",
    website: row.website ?? "",
    batchId: row.batch,
    businessId: batch?.business ?? "",
    ...(row.expand?.registered_in_business?.name ? { registeredIn: row.expand.registered_in_business.name } : {}),
    contactStatus: normalizeLeadStatus(row.contact_status),
    lastContactedAt: fromPbDate(row.last_contacted_at),
  };
}

function toContact(row: ContactRow, leadName?: string): LeadContact {
  return {
    id: row.id,
    leadId: row.lead,
    leadName: leadName ?? row.expand?.lead?.name ?? "",
    channel: normalizeChannel(row.channel),
    message: row.message ?? "",
    status: isContactStatus(row.status) ? row.status : "contacted",
    notes: row.notes ?? "",
    contactedAt: fromPbDate(row.contacted_at) ?? row.contacted_at,
    created: fromPbDate(row.created) ?? row.created,
  };
}

function validIso(value: string | undefined) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function findUserLeads(scope: BusinessScope, query: string, limit = 10): Promise<LeadMatch[]> {
  const term = query.trim().slice(0, 120);
  if (!term) return [];
  const result = await withScope(scope, (f) => pocketBaseFetch<List<LeadRow>>(listPath("leads", {
    // PocketBase `~` is a case-insensitive contains (LIKE).
    filter: `${f.lead} && name ~ ${quote(term)}`,
    sort: "-last_contacted_at,name",
    perPage: String(clampInt(limit, 1, 10, 10)),
    skipTotal: "1",
    expand: LEAD_EXPAND,
    fields: LEAD_FIELDS,
  })));
  return result.items.map(toLead);
}

export type MentionLead = Pick<LeadMatch, "id" | "name" | "category" | "city" | "phone" | "website" | "contactStatus"> & { batchDate: string | null; saved: boolean };
type MentionRow = LeadRow & { saved_at?: string; expand?: { batch?: { created_at?: string } } };
const MENTION_CANDIDATES = 50;
const MENTION_FIELDS = `${LEAD_FIELDS},saved_at,expand.batch.created_at`;

function toMention(row: MentionRow): MentionLead {
  const lead = toLead(row);
  return { id: lead.id, name: lead.name, category: lead.category, city: lead.city, phone: lead.phone, website: lead.website, contactStatus: lead.contactStatus, batchDate: fromPbDate(row.expand?.batch?.created_at), saved: Boolean(row.saved_at) };
}

export const SIDEBAR_VIEWS = ["saved", "recent", "contacted"] as const;
export type SidebarView = (typeof SIDEBAR_VIEWS)[number];
const SIDEBAR_QUERY: Record<SidebarView, { filter: string; sort: string }> = {
  saved: { filter: `saved_at != ""`, sort: "-saved_at" },
  recent: { filter: "", sort: "-created_at,name" },
  contacted: { filter: `last_contacted_at != ""`, sort: "-last_contacted_at" },
};

/** Leadtita sidebar tabs: saved (newest first), recently generated, recently contacted. */
export async function listSidebarLeads(scope: BusinessScope, view: SidebarView, limit = 30): Promise<MentionLead[]> {
  const { filter, sort } = SIDEBAR_QUERY[view];
  const result = await withScope(scope, (f) => pocketBaseFetch<List<MentionRow>>(listPath("leads", {
    filter: [f.lead, filter].filter(Boolean).join(" && "),
    sort,
    perPage: String(clampInt(limit, 1, 150, 30)),
    skipTotal: "1",
    expand: LEAD_EXPAND,
    fields: MENTION_FIELDS,
  })));
  return result.items.map(toMention);
}

/** Saves or unsaves one of the user's leads. Ownership is checked before writing. */
export async function setLeadSaved(owner: Owner, leadId: string, saved: boolean): Promise<boolean> {
  if (!(await getUserLead(owner, leadId))) return false;
  await pocketBaseFetch(recordPath("leads", leadId), { method: "PATCH", body: JSON.stringify({ saved_at: saved ? toPbDate(new Date().toISOString()) : "" }) });
  logLead(owner, "lead_update", leadId, { saved });
  return true;
}

export async function setLeadsSaved(owner: Owner, leadIds: string[], saved: boolean): Promise<string[]> {
  const ids = [...new Set(leadIds)].filter((id) => /^[a-zA-Z0-9]{15}$/.test(id)).slice(0, 150);
  if (!ids.length) return [];
  const owned = await withScope(owner, (f) => pocketBaseFetch<List<{ id: string }>>(listPath("leads", {
    filter: `${f.lead} && (${ids.map((id) => `id = ${quote(id)}`).join(" || ")})`,
    perPage: "150",
    skipTotal: "1",
    fields: "id",
  })));
  const ownedIds = owned.items.map(({ id }) => id);
  const savedIds: string[] = [];
  for (let offset = 0; offset < ownedIds.length; offset += 5) {
    const chunk = ownedIds.slice(offset, offset + 5);
    const results = await Promise.all(chunk.map(async (id) => {
      try {
        await pocketBaseFetch(recordPath("leads", id), { method: "PATCH", body: JSON.stringify({ saved_at: saved ? toPbDate(new Date().toISOString()) : "" }) });
        return id;
      } catch { return null; }
    }));
    savedIds.push(...results.filter((id): id is string => Boolean(id)));
  }
  if (savedIds.length) logLead(owner, "lead_update", savedIds.length === 1 ? savedIds[0] : "", { saved, count: savedIds.length });
  return savedIds;
}

export async function setBatchLeadsSaved(owner: Owner, batchId: string, saved = true): Promise<string[] | null> {
  if (!/^[a-zA-Z0-9]{15}$/.test(batchId)) return null;
  const batches = await withScope(owner, (f) => pocketBaseFetch<List<{ id: string }>>(listPath("lead_batches", { filter: `id = ${quote(batchId)} && ${f.batch}`, perPage: "1", skipTotal: "1", fields: "id" })));
  if (!batches.items.length) return null;
  const leads = await pocketBaseFetch<List<{ id: string; saved_at?: string }>>(listPath("leads", { filter: `batch = ${quote(batchId)}`, perPage: "150", skipTotal: "1", fields: "id,saved_at" }));
  if (!saved) return setLeadsSaved(owner, leads.items.filter((lead) => Boolean(lead.saved_at)).map(({ id }) => id), false);
  const alreadySaved = leads.items.filter((lead) => Boolean(lead.saved_at)).map(({ id }) => id);
  const newlySaved = await setLeadsSaved(owner, leads.items.filter((lead) => !lead.saved_at).map(({ id }) => id), true);
  return [...alreadySaved, ...newlySaved];
}

/**
 * Chat @mentions. Empty query: most recently contacted leads. Otherwise every word must appear in the name
 * (PocketBase `~` is case-insensitive LIKE, not accent-insensitive), then ranked: name starts with the query,
 * every word starts a name word, then plain contains; ties keep the most recently contacted.
 */
export async function searchMentionLeads(scope: BusinessScope, query: string, limit = 6): Promise<MentionLead[]> {
  const words = query.trim().slice(0, 80).split(/\s+/).filter(Boolean).slice(0, 5);
  const result = await withScope(scope, (f) => pocketBaseFetch<List<MentionRow>>(listPath("leads", {
    filter: [f.lead, ...words.map((word) => `name ~ ${quote(word)}`)].join(" && "),
    sort: "-last_contacted_at,name",
    perPage: String(words.length ? MENTION_CANDIDATES : limit),
    skipTotal: "1",
    expand: LEAD_EXPAND,
    fields: MENTION_FIELDS,
  })));
  const needle = normalizeForMatch(words.join(" "));
  const tokens = needle.split(" ").filter(Boolean);
  const rank = (name: string) => {
    const normalized = normalizeForMatch(name);
    if (!needle) return 0;
    if (normalized.startsWith(needle)) return 3;
    const nameWords = normalized.split(" ");
    return tokens.every((token) => nameWords.some((word) => word.startsWith(token))) ? 2 : 1;
  };
  // ponytail: ranks the 50 most recently contacted matches; a broad query on a huge account may miss a better one further down.
  return result.items
    .map((row, order) => ({ row, order, score: rank(row.name ?? "") }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ row }) => toMention(row));
}

/**
 * Filtro de archivado de "Mis leads". Hasta que se aplica la migración archived_at, PocketBase responde 400 al filtrar por ese campo:
 * la lista normal reintenta sin el filtro (nada archivado todavía) para no romperse; la vista Archivados falla como corresponde.
 */
export async function withArchiveFilter<T>(archived: boolean, run: (archiveFilter: string) => Promise<T>): Promise<T> {
  try {
    return await run(archived ? `archived_at != ""` : `archived_at = ""`);
  } catch (error) {
    if (archived || !(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
    return run("");
  }
}

/** Leads del usuario paginados, con filtro opcional por estado de contacto y por nombre. Los archivados solo salen con `archived`. */
export async function listUserLeads(
  scope: BusinessScope,
  opts: { page?: number; perPage?: number; status?: LeadContactStatus; query?: string; archived?: boolean },
): Promise<{ items: LeadMatch[]; page: number; totalPages: number }> {
  const filters: string[] = [];
  // PocketBase guarda el estado vacío como "" para los leads sin contactar.
  if (opts.status) filters.push(`contact_status = ${quote(opts.status === "not_contacted" ? "" : opts.status)}`);
  const term = opts.query?.trim().slice(0, 120);
  if (term) filters.push(`name ~ ${quote(term)}`);
  const archived = Boolean(opts.archived);
  const result = await withScope(scope, (f) => withArchiveFilter(archived, (archiveFilter) => pocketBaseFetch<List<LeadRow>>(listPath("leads", {
    filter: [f.lead, ...filters, archiveFilter].filter(Boolean).join(" && "),
    sort: archived ? "-archived_at,name" : "name",
    page: String(clampInt(opts.page, 1, 10_000, 1)),
    perPage: String(clampInt(opts.perPage, 1, 50, 20)),
    expand: LEAD_EXPAND,
    fields: LEAD_FIELDS,
  }))));
  return { items: result.items.map(toLead), page: result.page, totalPages: result.totalPages };
}

const ARCHIVE_OWNERSHIP_CHUNK = 100;
const ARCHIVE_WRITE_CONCURRENCY = 8;

/**
 * Archiva o desarchiva leads del usuario. Ownership filtrado en el servidor (los ids del cliente nunca se usan sin cruzar con batch.user);
 * los ids ajenos o inexistentes se ignoran. Devuelve los ids propios que quedaron en el estado pedido (incluye los que ya estaban así).
 * PocketBase no tiene update masivo: ownership en trozos de 100 ids en paralelo y PATCH con concurrencia acotada solo de los que cambian.
 */
export async function setLeadsArchived(owner: Owner, leadIds: string[], archived: boolean): Promise<string[]> {
  const ids = parseArchiveIds(leadIds) ?? [];
  const owned = (await withScope(owner, (f) => Promise.all(chunk(ids, ARCHIVE_OWNERSHIP_CHUNK).map((part) => pocketBaseFetch<List<{ id: string; archived_at?: string }>>(listPath("leads", {
    filter: `${f.lead} && (${part.map((id) => `id = ${quote(id)}`).join(" || ")})`,
    perPage: String(ARCHIVE_OWNERSHIP_CHUNK),
    skipTotal: "1",
    fields: "id,archived_at",
  })))))).flatMap((result) => result.items);
  // Sin la migración PocketBase omite el campo y el PATCH se ignoraría en silencio: falla en voz alta.
  if (owned.some((row) => typeof row.archived_at !== "string")) throw new Error("leads.archived_at is missing: apply pb_migrations/1796100000_add_lead_archived_at.js");
  const done = owned.filter((row) => Boolean(row.archived_at) === archived).map((row) => row.id);
  const body = JSON.stringify({ archived_at: archived ? toPbDate(new Date().toISOString()) : "" });
  for (const group of chunk(owned.filter((row) => Boolean(row.archived_at) !== archived), ARCHIVE_WRITE_CONCURRENCY)) {
    const results = await Promise.all(group.map(async ({ id }) => {
      try {
        await pocketBaseFetch(recordPath("leads", id), { method: "PATCH", body });
        return id;
      } catch { return null; }
    }));
    done.push(...results.filter((id): id is string => Boolean(id)));
  }
  logLead(owner, "lead_update", done.length === 1 ? done[0] : "", { archived, count: done.length });
  return done;
}

/** Lead propio por id. Con scope además debe ser del negocio activo; con userId solo se exige que sea del usuario. */
export async function getUserLead(owner: Owner, leadId: string): Promise<LeadMatch | null> {
  if (!leadId) return null;
  const result = await withScope(owner, (f) => pocketBaseFetch<List<LeadRow>>(listPath("leads", {
    filter: `id = ${quote(leadId)} && ${f.lead}`,
    perPage: "1",
    skipTotal: "1",
    expand: LEAD_EXPAND,
    fields: LEAD_FIELDS,
  })));
  return result.items[0] ? toLead(result.items[0]) : null;
}

async function requireLead(owner: Owner, leadId: string) {
  const lead = await getUserLead(owner, leadId);
  if (!lead) throw new Error("Lead not found.");
  return lead;
}

/**
 * Registra un contacto. El contacto cuelga del negocio del lead (el de su lote): un envío por el WhatsApp/Gmail de otro negocio no lo mueve.
 * `opts.businessId` solo se usa si el lote del lead todavía no tiene negocio (datos sin backfill).
 */
export async function recordLeadContact(owner: Owner, input: RecordContactInput, opts: { businessId?: string; /** Cuenta de envío (Inbox/Outbox); `sender` = miembro dueño de la cuenta personal. Sin migración 1797700000 PocketBase ignora ambos. */ account?: "own" | "business"; sender?: string; /** Quien envió (id de usuario); sin migración 1798700000 PocketBase lo ignora. Por defecto el actor del scope. */ author?: string; /** Inbox compartido: quien respondió desde la cuenta de otro. */ sentBy?: string } = {}): Promise<LeadContact> {
  const userId = ownerUserId(owner);
  const lead = await requireLead(owner, input.leadId);
  const businessId = lead.businessId || opts.businessId || "";
  const contactedAt = validIso(input.contactedAt);
  if (!contactedAt) throw new Error("Invalid contactedAt.");
  const status: ContactStatus = isContactStatus(input.status) ? input.status : "contacted";
  const created = await pocketBaseFetch<ContactRow>("/api/collections/lead_contacts/records", {
    method: "POST",
    body: JSON.stringify({
      lead: lead.id,
      user: userId,
      ...(businessId ? { business: businessId } : {}),
      ...((opts.author ?? (typeof owner === "string" ? "" : owner.actorId ?? "")) ? { author: opts.author ?? (typeof owner === "string" ? "" : owner.actorId) } : {}),
      ...(opts.account ? { account: opts.account, sender: opts.account === "own" ? opts.sender ?? "" : "" } : {}),
      channel: normalizeChannel(input.channel),
      message: (input.message ?? "").slice(0, 4000),
      status,
      notes: (input.notes ?? "").slice(0, 2000),
      contacted_at: toPbDate(contactedAt),
    }),
  });
  // A plain "contacted" log doesn't downgrade a lead that already replied / has a meeting / closed.
  const nextStatus = input.status || lead.contactStatus === "not_contacted" ? status : lead.contactStatus;
  const lastContactedAt = lead.lastContactedAt && lead.lastContactedAt > contactedAt ? lead.lastContactedAt : contactedAt;
  await pocketBaseFetch(recordPath("leads", lead.id), {
    method: "PATCH",
    body: JSON.stringify({ contact_status: nextStatus, last_contacted_at: toPbDate(lastContactedAt) }),
  });
  logStatusChange(owner, lead.id, lead.contactStatus, nextStatus);
  return toContact(created, lead.name);
}

/** Repairs the lead summary when a retried delivery callback finds its contact log already saved. */
export async function ensureLeadContacted(owner: Owner, leadId: string, contactedAtValue: string): Promise<void> {
  const lead = await requireLead(owner, leadId);
  const contactedAt = validIso(contactedAtValue);
  if (!contactedAt) throw new Error("Invalid contactedAt.");
  if (lead.contactStatus !== "not_contacted") return;
  const lastContactedAt = lead.lastContactedAt && lead.lastContactedAt > contactedAt ? lead.lastContactedAt : contactedAt;
  await pocketBaseFetch(recordPath("leads", lead.id), {
    method: "PATCH",
    body: JSON.stringify({ contact_status: "contacted", last_contacted_at: toPbDate(lastContactedAt) }),
  });
}

export async function updateLeadContactStatus(owner: Owner, leadId: string, status: ContactStatus): Promise<LeadMatch> {
  if (!isContactStatus(status)) throw new Error("Invalid status.");
  const lead = await requireLead(owner, leadId);
  await pocketBaseFetch(recordPath("leads", lead.id), { method: "PATCH", body: JSON.stringify({ contact_status: status }) });
  logStatusChange(owner, lead.id, lead.contactStatus, status);
  return { ...lead, contactStatus: status };
}

/** Light directory of the user's leads for fuzzy name matching in the chat. */
export async function listLeadDirectory(scope: BusinessScope): Promise<LeadMatch[]> {
  // ponytail: capped at 4 * 500 leads per business; move to a server-side search index if users outgrow it.
  const rows = await withScope(scope, (f) => fetchAllPages<LeadRow>("leads", { filter: f.lead, sort: "-last_contacted_at,name", expand: LEAD_EXPAND, fields: LEAD_FIELDS }, 4));
  return rows.map(toLead);
}

export async function getLeadContact(owner: Owner, contactId: string): Promise<LeadContact | null> {
  if (!contactId) return null;
  const result = await withScope(owner, (f) => pocketBaseFetch<List<ContactRow>>(listPath("lead_contacts", {
    filter: `id = ${quote(contactId)} && ${f.contact}`,
    perPage: "1",
    skipTotal: "1",
    expand: "lead",
    fields: CONTACT_FIELDS,
  })));
  return result.items[0] ? toContact(result.items[0]) : null;
}

/** Recomputes the lead's last_contacted_at from its remaining contacts; no contacts left = not contacted. */
async function refreshLeadSummary(owner: Owner, leadId: string, status?: ContactStatus) {
  const { items } = await listLeadContacts(owner, { leadId, perPage: 1 });
  const latest = items[0];
  const patch: Record<string, string> = { last_contacted_at: latest ? toPbDate(latest.contactedAt) : "" };
  if (!latest) patch.contact_status = "";
  else if (status) patch.contact_status = status;
  await pocketBaseFetch(recordPath("leads", leadId), { method: "PATCH", body: JSON.stringify(patch) });
}

export type LeadContactPatch = Partial<Pick<RecordContactInput, "channel" | "message" | "contactedAt" | "status" | "notes">>;

export async function updateLeadContact(owner: Owner, contactId: string, patch: LeadContactPatch): Promise<LeadContact> {
  const contact = await getLeadContact(owner, contactId);
  if (!contact) throw new Error("Contact not found.");
  const lead = await requireLead(owner, contact.leadId);
  const body: Record<string, string> = {};
  if (patch.channel !== undefined) body.channel = normalizeChannel(patch.channel);
  if (patch.message !== undefined) body.message = patch.message.slice(0, 4000);
  if (patch.notes !== undefined) body.notes = patch.notes.slice(0, 2000);
  if (patch.status !== undefined) {
    if (!isContactStatus(patch.status)) throw new Error("Invalid status.");
    body.status = patch.status;
  }
  if (patch.contactedAt !== undefined) {
    const contactedAt = validIso(patch.contactedAt);
    if (!contactedAt) throw new Error("Invalid contactedAt.");
    body.contacted_at = toPbDate(contactedAt);
  }
  const saved = await pocketBaseFetch<ContactRow>(recordPath("lead_contacts", contact.id), { method: "PATCH", body: JSON.stringify(body) });
  if (body.contacted_at || body.status) await refreshLeadSummary(owner, contact.leadId, patch.status);
  if (patch.status) logStatusChange(owner, lead.id, lead.contactStatus, patch.status);
  return toContact(saved, contact.leadName);
}

export async function deleteLeadContact(owner: Owner, contactId: string): Promise<LeadContact> {
  const contact = await getLeadContact(owner, contactId);
  if (!contact) throw new Error("Contact not found.");
  await requireLead(owner, contact.leadId);
  await pocketBaseFetch(recordPath("lead_contacts", contact.id), { method: "DELETE" });
  await refreshLeadSummary(owner, contact.leadId);
  logLead(owner, "lead_contact_note", contact.leadId, { deleted: true, contactId: contact.id }, "lead");
  return contact;
}

export async function listLeadContacts(
  owner: Owner,
  opts: { leadId?: string; from?: string; to?: string; page?: number; perPage?: number; /** Cláusula PocketBase extra (ya armada y con valores escapados por el llamador). */ extraFilter?: string },
): Promise<{ items: LeadContact[]; page: number; totalPages: number }> {
  // Contacts carry `user` and `business`, so filtering by them is the ownership check (solo userId: todos los negocios del usuario).
  const filters: string[] = [];
  if (opts.leadId) filters.push(`lead = ${quote(opts.leadId)}`);
  if (opts.extraFilter) filters.push(opts.extraFilter);
  const from = validIso(opts.from);
  const to = validIso(opts.to);
  if (from) filters.push(`contacted_at >= ${quote(toPbDate(from))}`);
  if (to) filters.push(`contacted_at <= ${quote(toPbDate(to))}`);
  const result = await withScope(owner, (f) => pocketBaseFetch<List<ContactRow>>(listPath("lead_contacts", {
    filter: [f.contact, ...filters].join(" && "),
    sort: "-contacted_at",
    page: String(clampInt(opts.page, 1, 10_000, 1)),
    perPage: String(clampInt(opts.perPage, 1, 100, 20)),
    expand: "lead",
    fields: CONTACT_FIELDS,
  })));
  return { items: result.items.map((row) => toContact(row)), page: result.page, totalPages: result.totalPages };
}

/** Páginas pedidas a la vez dentro de un mismo listado: acota la concurrencia contra PocketBase. */
const PAGE_CONCURRENCY = 5;

async function fetchAllPages<T>(collection: string, params: Record<string, string>, maxPages = 20): Promise<T[]> {
  // ponytail: capped at maxPages * 500 rows per user; move to SQL aggregation if users outgrow it.
  const pageOf = (page: number) => pocketBaseFetch<List<T>>(listPath(collection, { ...params, page: String(page), perPage: "500" }));
  // La primera página dice cuántas hay; el resto se pide en paralelo (antes: una por una, un viaje a PocketBase por página).
  const first = await pageOf(1);
  const rows: T[] = [...first.items];
  const last = Math.min(first.totalPages, maxPages);
  for (let from = 2; from <= last; from += PAGE_CONCURRENCY) {
    const batch = await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, last - from + 1) }, (_, index) => pageOf(from + index)));
    for (const result of batch) rows.push(...result.items);
  }
  return rows;
}

/** Respuestas recientes que cuentan (regla de 2 minutos de summarizeReplies), más nuevas primero. */
export async function listRecentReplies(scope: BusinessScope, limit = RECENT_REPLIES_LIMIT): Promise<LeadContact[]> {
  return withScope(scope, (f) => recentReplies(f.contact, limit));
}

async function recentReplies(contactFilter: string, limit: number): Promise<LeadContact[]> {
  const size = clampInt(limit, 1, 100, RECENT_REPLIES_LIMIT);
  const replyFilter = [...REPLY_STATUSES].map((status) => `status = ${quote(status)}`).join(" || ");
  // Pide de más: las respuestas automáticas descartadas no deben dejar la página corta.
  const result = await pocketBaseFetch<List<ContactRow>>(listPath("lead_contacts", {
    filter: `${contactFilter} && (${replyFilter})`,
    sort: "-contacted_at",
    perPage: String(Math.min(100, size * 2)),
    skipTotal: "1",
    expand: "lead",
    fields: CONTACT_FIELDS,
  }));
  const replies = result.items.map((row) => toContact(row));
  const candidates = replies.filter((contact) => contact.status === "replied");
  if (!candidates.length) return replies.slice(0, size);
  // Envíos de los mismos leads (solo campos livianos) para medir el tiempo hasta la respuesta.
  const leadIds = [...new Set(candidates.map((contact) => contact.leadId))];
  const sentRows = await fetchAllPages<{ id: string; lead: string; contacted_at: string }>("lead_contacts", {
    filter: `${contactFilter} && status = "contacted" && (${leadIds.map((id) => `lead = ${quote(id)}`).join(" || ")})`,
    sort: "-contacted_at",
    fields: "id,lead,contacted_at",
  }, 2);
  const sent: LeadContact[] = sentRows.map((row) => ({
    id: row.id, leadId: row.lead, leadName: "", channel: "other", message: "", status: "contacted", notes: "",
    contactedAt: fromPbDate(row.contacted_at) ?? row.contacted_at, created: "",
  }));
  return selectRecentReplies([...replies, ...sent], size);
}

/** Contactos (campos livianos) y leads contactados del negocio: base común de las métricas y de la lista "Contactados". */
async function loadMetricsInputs(scope: BusinessScope) {
  const [contactRows, leadRows] = await withScope(scope, (f) => Promise.all([
    fetchAllPages<{ id: string; lead: string; channel: string; status: string; contacted_at: string }>("lead_contacts", {
      filter: f.contact,
      sort: "-contacted_at",
      fields: "id,lead,channel,status,contacted_at",
    }),
    fetchAllPages<LeadRow>("leads", {
      filter: `${f.lead} && last_contacted_at != ""`,
      sort: "last_contacted_at",
      expand: LEAD_EXPAND,
      fields: LEAD_FIELDS,
    }),
  ]));
  const contacts: MetricsContactRow[] = contactRows.map((row) => ({
    id: row.id,
    leadId: row.lead,
    channel: normalizeChannel(row.channel),
    status: row.status,
    contactedAt: fromPbDate(row.contacted_at) ?? row.contacted_at,
  }));
  return { contacts, leads: new Map(leadRows.map((row) => [row.id, toLead(row)])) };
}

function validRange(range: { from: string; to: string }) {
  const from = validIso(range.from);
  const to = validIso(range.to);
  if (!from || !to) throw new Error("Invalid range.");
  return { from, to };
}

export async function getLeadSuiteMetrics(scope: BusinessScope, range: { from: string; to: string }): Promise<LeadSuiteMetrics> {
  const checked = validRange(range);
  // Two independent queries in parallel: all contacts (light fields) and all contacted leads.
  const { contacts, leads } = await loadMetricsInputs(scope);
  return computeLeadSuiteMetrics(contacts, leads, checked);
}

/** Métricas y lista de leads contactados del rango con una sola carga de datos (pestaña "Contactados"). */
export async function getLeadSuiteDashboard(scope: BusinessScope, range: { from: string; to: string }): Promise<{ metrics: LeadSuiteMetrics; contactedLeads: ContactedLead[] }> {
  const checked = validRange(range);
  const { contacts, leads } = await loadMetricsInputs(scope);
  return { metrics: computeLeadSuiteMetrics(contacts, leads, checked), contactedLeads: selectContactedInRange(contacts, leads, checked) };
}

export async function listWeeklyReportUsers(page: number): Promise<{ items: { id: string; email: string; name: string; locale: string }[]; totalPages: number }> {
  const since = toPbDate(new Date(Date.now() - 30 * 86_400_000));
  const result = await pocketBaseFetch<List<{ id: string; email: string; name?: string }>>(listPath("users", {
    filter: `lead_contacts_via_user.contacted_at >= ${quote(since)}`,
    sort: "created",
    page: String(clampInt(page, 1, 10_000, 1)),
    perPage: "100",
    fields: "id,email,name",
  }));
  // ponytail: users have no locale field yet; default locale until one exists.
  return { items: result.items.map((user) => ({ id: user.id, email: user.email, name: user.name ?? "", locale: "es" })), totalPages: result.totalPages };
}

/** Reporte de un negocio y una semana: único por (usuario, negocio, semana). */
export async function saveWeeklyReport(scope: BusinessScope, report: WeeklyReport): Promise<void> {
  const userId = scope.userId;
  const weekStart = toPbDate(weekStartIso(report.weekStart));
  const body = JSON.stringify({
    user: userId,
    ...(scope.businessId ? { business: scope.businessId } : {}),
    week_start: weekStart,
    summary: report.summary,
    suggestions: report.suggestions,
    metrics: report.metrics,
    // Rango de la semana (1..7; 0 = sin actividad). PocketBase ignora el campo hasta que se aplique su migración.
    week_rank: storedRank(weeklyRankIndex(activityFromMetrics(report.metrics))),
    sent_at: report.sentAt ? toPbDate(report.sentAt) : "",
  });
  // f.contact = usuario + negocio: sirve igual para cualquier colección con ambas columnas (reportes incluidos).
  const existing = await withScope(businessLevel(scope), (f) => pocketBaseFetch<List<{ id: string }>>(listPath("lead_suite_reports", {
    filter: `${f.contact} && week_start = ${quote(weekStart)}`,
    perPage: "1",
    skipTotal: "1",
    fields: "id",
  })));
  const id = existing.items[0]?.id;
  await pocketBaseFetch(id ? recordPath("lead_suite_reports", id) : "/api/collections/lead_suite_reports/records", { method: id ? "PATCH" : "POST", body });
}

export async function getLatestWeeklyReport(scope: BusinessScope): Promise<WeeklyReport | null> {
  let result: List<ReportRow>;
  try {
    result = await withScope(businessLevel(scope), (f) => pocketBaseFetch<List<ReportRow>>(listPath("lead_suite_reports", {
      filter: f.contact,
      sort: "-week_start",
      perPage: "1",
      skipTotal: "1",
      fields: "id,week_start,summary,suggestions,metrics,sent_at",
    })));
  } catch (error) {
    // The report is optional: a missing collection (migration not applied) must not take the dashboard down.
    if (error instanceof PocketBaseRequestError && error.status === 404) {
      console.error("Lead Suite weekly report unavailable:", error.operation, error.detail.slice(0, 200));
      return null;
    }
    throw error;
  }
  const row = result.items[0];
  if (!row || !row.metrics) return null;
  return {
    weekStart: (fromPbDate(row.week_start) ?? row.week_start).slice(0, 10),
    summary: row.summary ?? "",
    suggestions: Array.isArray(row.suggestions) ? row.suggestions.filter((s): s is string => typeof s === "string") : [],
    metrics: row.metrics,
    sentAt: fromPbDate(row.sent_at),
  };
}

// ---------- Leadtita: idempotency helpers and extra capabilities ----------

/** Same user + lead + channel + time + message already logged (a confirmed card replayed). */
export async function findDuplicateContact(owner: Owner, input: RecordContactInput): Promise<LeadContact | null> {
  const contactedAt = validIso(input.contactedAt);
  if (!contactedAt) return null;
  const result = await withScope(owner, (f) => pocketBaseFetch<List<ContactRow>>(listPath("lead_contacts", {
    filter: [
      f.contact,
      `lead = ${quote(input.leadId)}`,
      `channel = ${quote(normalizeChannel(input.channel))}`,
      `contacted_at = ${quote(toPbDate(contactedAt))}`,
      `message = ${quote((input.message ?? "").slice(0, 4000))}`,
    ].join(" && "),
    perPage: "1",
    skipTotal: "1",
    expand: "lead",
    fields: CONTACT_FIELDS,
  })));
  return result.items[0] ? toContact(result.items[0]) : null;
}

export type LeadPainEvidence = { tag: string; detail: string; sources: { label: string; quote: string; url: string }[] };
export type LeadProfile = { phone: string; website: string; address: string; socialProfiles: string; mapsUrl: string; imageUrl: string; description: string; openingHours: string; customerTopics: string };
export type LeadPainBrief = {
  lead: LeadMatch;
  email: string;
  profile: LeadProfile;
  tags: string[];
  report: string;
  proposals: { variant: string; service: string; message: string }[];
  pains: LeadPainEvidence[];
  analyzed: boolean;
  focus: string;
};

/** Most mentioned topics of the place's customers (dishes, products): a hint, never a catalog. */
function customerTopics(value: unknown) {
  if (!Array.isArray(value)) return "";
  return value.flatMap((item) => item && typeof item === "object" && typeof (item as { topic?: unknown }).topic === "string" ? [(item as { topic: string }).topic.slice(0, 40)] : []).slice(0, 8).join(", ");
}

/** What Leadtita needs to draft a message: analyzed pains, proposals and contact data. */
export async function getLeadPainBrief(owner: Owner, leadId: string): Promise<LeadPainBrief | null> {
  const lead = await getUserLead(owner, leadId);
  if (!lead) return null;
  const row = await pocketBaseFetch<{ email?: string; pain_points?: string; pain_points_detail?: AnalysisDetail | null; phone?: string; website?: string; address?: string; social_profiles?: string; maps_url?: string; source_context?: Record<string, unknown> | null }>(
    `${recordPath("leads", lead.id)}?fields=email,pain_points,pain_points_detail,phone,website,address,social_profiles,maps_url,source_context`,
  );
  const context = row.source_context ?? {};
  const ctx = (key: string) => typeof context[key] === "string" ? context[key] as string : "";
  const detail = row.pain_points_detail;
  const tags = Array.isArray(detail?.tags) ? detail.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 4) : [];
  return {
    lead,
    email: row.email ?? "",
    profile: { phone: row.phone ?? "", website: row.website ?? "", address: row.address ?? "", socialProfiles: row.social_profiles ?? "", mapsUrl: row.maps_url ?? "", imageUrl: ctx("image_url"), description: ctx("description") || ctx("owner_description"), openingHours: ctx("opening_hours"), customerTopics: customerTopics(context.review_topics) },
    tags,
    report: (detail?.report || row.pain_points || "").slice(0, 1200),
    proposals: Array.isArray(detail?.proposals) ? detail.proposals.slice(0, 2).map((p) => ({ variant: p.variant, service: p.service, message: p.message.slice(0, 1200) })) : [],
    pains: Array.isArray(detail?.findings) ? detail.findings.slice(0, 4).map((finding) => ({
      tag: (finding.tag || finding.title || "").slice(0, 100),
      detail: (finding.detail || "").slice(0, 280),
      sources: Array.isArray(finding.sources) ? finding.sources.slice(0, 3).map((source) => ({
        label: (source.label || "").slice(0, 120),
        quote: (source.text || "").slice(0, 280),
        url: /^https?:\/\//i.test(source.url || "") ? source.url.slice(0, 1000) : "",
      })).filter((source) => source.label || source.quote || source.url) : [],
    })).filter((pain) => pain.tag || pain.detail || pain.sources.length) : [],
    analyzed: detail?.status === "completed" || tags.length > 0,
    focus: detail?.focus ?? "",
  };
}

export type ManualLeadInput = { name: string; category?: string; city?: string; phone?: string; email?: string; website?: string };
export const MANUAL_BATCH_COUNTRY = "Manual";
/** Country of the batches created by a Leadtita import into a new batch. */
export const IMPORT_BATCH_COUNTRY = "Importado";

/** lead_batches.requested_count / result_count max (migration 1794151147): one batch never holds more leads than this. */
export const BATCH_LEAD_CAPACITY = 150;

/** Splits rows into consecutive groups of at most `size` (each group fits one lead batch). */
export function chunkForBatches<T>(items: T[], size = BATCH_LEAD_CAPACITY): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) groups.push(items.slice(index, index + size));
  return groups;
}

/** A lead somebody already worked (contact status or a logged contact): never discarded by a batch filter, so its cost is never refunded. */
export function isWorkedLead(lead: { contactStatus?: string; lastContactedAt?: string | null }): boolean {
  return Boolean(lead.contactStatus && lead.contactStatus !== "not_contacted") || Boolean(lead.lastContactedAt);
}

type ManualRecord = Record<string, unknown>;

/**
 * Saves leads into the scope's "Manual" batches, opening a new Manual batch whenever the current one is full (150), so the
 * counters never exceed the collection max. Counters match what was really saved.
 */
export async function saveManualLeadRecords(scope: BusinessScope, records: ManualRecord[]): Promise<{ created: number; failed: number; batchId: string }> {
  let created = 0;
  let failed = 0;
  let firstBatchId = "";
  let index = 0;
  while (index < records.length) {
    // Oldest Manual batch with room left (both counters under the max); none = a new one sized for this chunk.
    const open = await withScope(scope, (f) => pocketBaseFetch<List<{ id: string; result_count?: number; requested_count?: number }>>(listPath("lead_batches", {
      filter: `${f.batch} && country = ${quote(MANUAL_BATCH_COUNTRY)} && province = "" && district = "" && result_count < ${BATCH_LEAD_CAPACITY} && requested_count < ${BATCH_LEAD_CAPACITY}`,
      sort: "created_at",
      perPage: "1",
      skipTotal: "1",
      fields: "id,result_count,requested_count",
    })));
    const existing = open.items[0];
    const room = existing ? BATCH_LEAD_CAPACITY - Math.max(wholeCount(existing.result_count), wholeCount(existing.requested_count)) : BATCH_LEAD_CAPACITY;
    const chunk = records.slice(index, index + Math.max(1, room));
    // requested_count can't be 0: a new Manual batch starts at the chunk size and only result_count grows with each saved lead.
    const batchId = existing?.id ?? (await pocketBaseFetch<{ id: string }>("/api/collections/lead_batches/records", {
      method: "POST",
      body: JSON.stringify({
        user: scope.userId,
        business: scope.businessId,
        // Quien lo creó: el vendedor solo ve los lotes propios (el "Manual" de cada vendedor es suyo).
        created_by: scopeActorId(scope),
        keywords: [MANUAL_BATCH_COUNTRY],
        country: MANUAL_BATCH_COUNTRY,
        province: "",
        district: "",
        requested_count: chunk.length,
        result_count: 0,
        status: "completed",
        created_at: new Date().toISOString(),
      }),
    })).id;
    if (!firstBatchId) firstBatchId = batchId;
    const result = await createLeadRecords(batchId, chunk);
    created += result.created;
    failed += result.failed;
    if (result.created) {
      const counts: Record<string, number> = existing
        ? { "result_count+": result.created, "requested_count+": result.created }
        : { "result_count+": result.created, ...(result.created < chunk.length ? { requested_count: result.created } : {}) };
      await pocketBaseFetch(recordPath("lead_batches", batchId), { method: "PATCH", body: JSON.stringify(counts) });
    }
    index += chunk.length;
  }
  return { created, failed, batchId: firstBatchId };
}

/** Adds a lead to the user's "Manual" batch (created on first use, a new one when it fills up). Replaying the same lead returns the existing one. */
export async function addManualLead(scope: BusinessScope, input: ManualLeadInput): Promise<{ lead: LeadMatch; batchId: string; created: boolean }> {
  const name = input.name.trim().slice(0, 255);
  if (!name) throw new Error("Lead name is required.");
  const phone = (input.phone ?? "").trim().slice(0, 100);
  const email = (input.email ?? "").trim().slice(0, 500);
  // Replay guard across every Manual batch of the scope (a full batch rolls over to a new one).
  const duplicate = await withScope(scope, (f) => pocketBaseFetch<List<LeadRow>>(listPath("leads", {
    filter: `batch.country = ${quote(MANUAL_BATCH_COUNTRY)} && batch.province = "" && batch.district = "" && ${f.lead} && name = ${quote(name)} && phone = ${quote(phone)} && email = ${quote(email)}`,
    perPage: "1",
    skipTotal: "1",
    expand: LEAD_EXPAND,
    fields: LEAD_FIELDS,
  })));
  if (duplicate.items[0]) return { lead: toLead(duplicate.items[0]), batchId: duplicate.items[0].batch ?? "", created: false };

  const website = (input.website ?? "").trim();
  const city = (input.city ?? "").trim().slice(0, 160);
  const { created, batchId } = await saveManualLeadRecords(scope, [{
    name,
    category: (input.category ?? "").trim().slice(0, 500),
    address: city,
    phone,
    email,
    website: /^https?:\/\/\S+$/i.test(website) ? website.slice(0, 1000) : "",
    created_at: new Date().toISOString(),
  }]);
  if (!created) throw new Error("Couldn't save the lead.");
  logLead(scope, "lead_update", batchId, { manual: true }, "batch");
  const saved = await pocketBaseFetch<List<LeadRow>>(listPath("leads", {
    filter: `batch = ${quote(batchId)} && name = ${quote(name)}`,
    sort: "-created_at",
    perPage: "1",
    skipTotal: "1",
    expand: LEAD_EXPAND,
    fields: LEAD_FIELDS,
  }));
  if (!saved.items[0]) throw new Error("Couldn't read the saved lead.");
  return { lead: { ...toLead(saved.items[0]), city: city || toLead(saved.items[0]).city }, batchId, created: true };
}

/** A batch the user already launched with the same parameters after `sinceIso` (a confirmed search replayed). */
/** The batch a Leadtita card already launched (replay of the same card). Matched by card fingerprint only, so another card
 * from the same turn (e.g. the same search with different filters) is never mistaken for it. */
export async function findRecentBatch(scope: BusinessScope, opts: { sinceIso: string; cardKey: string }) {
  const result = await withScope(scope, (f) => pocketBaseFetch<List<{ id: string; result_count?: number; status?: string }>>(listPath("lead_batches", {
    filter: [f.batch, `created_at >= ${quote(toPbDate(opts.sinceIso))}`, `card_key = ${quote(opts.cardKey)}`].join(" && "),
    sort: "-created_at",
    perPage: "1",
    skipTotal: "1",
    fields: "id,result_count,status",
  })));
  return result.items[0] ?? null;
}

// ---------- Leadtita: batches (B refs), batch filter and lead edits ----------

export type BatchSummary = {
  id: string; keywords: string[]; country: string; province: string; district: string;
  requestedCount: number; resultCount: number; topupRounds: number; kind: string; createdAt: string;
};
type BatchRow = { id: string; keywords?: unknown; country?: string; province?: string; district?: string; requested_count?: number; result_count?: number; topup_rounds?: number; kind?: string; created_at?: string };
const BATCH_FIELDS = "id,keywords,country,province,district,requested_count,result_count,topup_rounds,kind,created_at";
const wholeCount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);

function toBatch(row: BatchRow): BatchSummary {
  return {
    id: row.id,
    keywords: Array.isArray(row.keywords) ? row.keywords.filter((keyword): keyword is string => typeof keyword === "string" && Boolean(keyword.trim())) : [],
    country: row.country ?? "", province: row.province ?? "", district: row.district ?? "",
    requestedCount: wholeCount(row.requested_count), resultCount: wholeCount(row.result_count), topupRounds: wholeCount(row.topup_rounds),
    kind: row.kind ?? "", createdAt: row.created_at ?? "",
  };
}

/** Only batches created by /api/search can be topped up (not the Manual batch or imports). */
export const isSearchBatch = (batch: BatchSummary) =>
  batch.kind !== "person" && batch.country !== MANUAL_BATCH_COUNTRY && batch.country !== IMPORT_BATCH_COUNTRY && batch.keywords.length > 0;

/** The user's most recent business batches, newest first. */
export async function listRecentBatches(scope: BusinessScope, limit = 10): Promise<BatchSummary[]> {
  const result = await withScope(scope, (f) => pocketBaseFetch<List<BatchRow>>(listPath("lead_batches", {
    filter: `${f.batch} && kind != "person"`,
    sort: "-created_at",
    perPage: String(clampInt(limit, 1, 20, 10)),
    skipTotal: "1",
    fields: BATCH_FIELDS,
  })));
  return result.items.map(toBatch);
}

export async function getUserBatch(owner: Owner, batchId: string): Promise<BatchSummary | null> {
  if (!batchId) return null;
  const result = await withScope(owner, (f) => pocketBaseFetch<List<BatchRow>>(listPath("lead_batches", {
    filter: `id = ${quote(batchId)} && ${f.batch}`,
    perPage: "1",
    skipTotal: "1",
    fields: BATCH_FIELDS,
  })));
  return result.items[0] ? toBatch(result.items[0]) : null;
}

export const MAX_FILTER_BATCH_LEADS = 150;
export type BatchLead = { id: string; name: string; phone: string; email: string; website: string; category: string; address: string; creditCost: number; contactStatus: string; lastContactedAt: string };
type BatchLeadRow = { id: string; name?: string; phone?: string; email?: string; website?: string; category?: string; address?: string; credit_cost?: number; contact_status?: string; last_contacted_at?: string };

/** Every lead of one of the user's batches; null when it has more than MAX_FILTER_BATCH_LEADS (never a partial list). */
export async function listBatchLeads(owner: Owner, batchId: string): Promise<BatchLead[] | null> {
  const result = await withScope(owner, (f) => pocketBaseFetch<List<BatchLeadRow>>(listPath("leads", {
    filter: `batch = ${quote(batchId)} && ${f.lead}`,
    sort: "created_at",
    perPage: String(MAX_FILTER_BATCH_LEADS + 1),
    skipTotal: "1",
    fields: "id,name,phone,email,website,category,address,credit_cost,contact_status,last_contacted_at",
  })));
  if (result.items.length > MAX_FILTER_BATCH_LEADS) return null;
  return result.items.map((row) => ({
    id: row.id, name: row.name ?? "", phone: row.phone ?? "", email: row.email ?? "", website: row.website ?? "",
        // Not wholeCount: campaign discounts make per-lead costs fractional, and the refund must return exactly that.
    category: row.category ?? "", address: row.address ?? "", creditCost: typeof row.credit_cost === "number" && Number.isFinite(row.credit_cost) ? Math.max(0, row.credit_cost) : 0,
    contactStatus: row.contact_status ?? "", lastContactedAt: row.last_contacted_at ?? "",
  }));
}

export const LEAD_EDIT_FIELDS = ["name", "phone", "email", "website", "category", "address"] as const;
export type LeadEditField = (typeof LEAD_EDIT_FIELDS)[number];
export type LeadEditPatch = Partial<Record<LeadEditField, string>>;
/** Column limits of the leads collection. */
const LEAD_EDIT_MAX: Record<LeadEditField, number> = { name: 255, phone: 100, email: 500, website: 1000, category: 500, address: 1000 };

/** Current editable values of one of the user's leads. */
export async function getUserLeadFields(owner: Owner, leadId: string): Promise<Record<LeadEditField, string> | null> {
  if (!leadId) return null;
  const result = await withScope(owner, (f) => pocketBaseFetch<List<Partial<Record<LeadEditField, string>>>>(listPath("leads", {
    filter: `id = ${quote(leadId)} && ${f.lead}`,
    perPage: "1",
    skipTotal: "1",
    fields: LEAD_EDIT_FIELDS.join(","),
  })));
  const row = result.items[0];
  return row ? Object.fromEntries(LEAD_EDIT_FIELDS.map((key) => [key, row[key] ?? ""])) as Record<LeadEditField, string> : null;
}

/** Edits a lead of the user. "" clears a field, except the name. Same values again = no-op (replay-safe). */
export async function updateUserLead(owner: Owner, leadId: string, patch: LeadEditPatch): Promise<LeadMatch> {
  const lead = await requireLead(owner, leadId);
  const body: LeadEditPatch = {};
  for (const key of LEAD_EDIT_FIELDS) {
    const value = patch[key];
    if (typeof value !== "string" || (key === "name" && !value.trim())) continue;
    body[key] = value.trim().slice(0, LEAD_EDIT_MAX[key]);
  }
  if (!Object.keys(body).length) return lead;
  await pocketBaseFetch(recordPath("leads", lead.id), { method: "PATCH", body: JSON.stringify(body) });
  logLead(owner, "lead_update", lead.id, { fields: Object.keys(body).join(",") });
  return {
    ...lead,
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.category !== undefined ? { category: body.category } : {}),
    ...(body.phone !== undefined ? { phone: body.phone } : {}),
    ...(body.website !== undefined ? { website: body.website } : {}),
  };
}
