import "server-only";
import { fromPbDate, normalizeChannel, summarizeReplies, toPbDate, type LeadContact } from "@/lib/lead-suite";
import { replyText, splitEmailLog } from "@/lib/lead-thread";
import {
  BOX_PAGE_SIZE, BOX_SCAN_ROWS, accountClause, channelClause, cursorClause, encodeBoxCursor, mineClause, pickConversations, previewOf, resolveAccountAccess,
  type AccountFilter, type BoxAccount, type BoxChannel, type BoxCursor, type BoxPage, type BoxScope, type BoxRole, type ChannelFilter, type InboxItem, type InboxLead, type OutboxItem,
} from "@/lib/message-boxes";
import { withScope, scopeActorId, type BusinessScope } from "@/lib/server/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import type { FeedAuthor } from "@/lib/workspace/types";
import { normalizeQuery, searchFilter } from "@/lib/server/proposals-feed";
import { readSellerChannels } from "@/lib/server/teams/send-accounts";
import { listSharedSellers } from "@/lib/server/teams/whatsapp-share";
import { managerInboxClause } from "@/lib/whatsapp-share";

// Casos de uso de Inbox y Outbox de "Mis propuestas". Leen lead_contacts con el MISMO alcance que Lead Suite (withScope: dueño y admin ven el negocio,
// el vendedor solo los leads de sus lotes) y le suman el filtro de cuenta (lib/message-boxes.ts). Nada se escribe acá.
//
// Inbox: respuestas de leads ("replied") sin las automáticas (regla de 2 minutos), una conversación por lead. Hoy solo entran por WhatsApp (callback del worker);
// el correo no se lee: Gmail tiene solo el permiso gmail.send (leerlo pediría gmail.readonly, un permiso restringido de Google).

type List<T> = { items: T[] };
type Row = {
  id: string; lead: string; channel: string; message?: string; status: string; notes?: string; contacted_at: string; created: string;
  account?: string; sender?: string; author?: string; expand?: { lead?: { name?: string; email?: string; phone?: string; website?: string; category?: string; address?: string } };
};
type SendRow = { id: string; lead: string; contacted_at: string };

const quote = (value: string) => JSON.stringify(value);
const FIELDS = "id,lead,channel,message,status,notes,contacted_at,created,account,sender,author,expand.lead.name,expand.lead.email,expand.lead.phone";
const INBOX_FIELDS = `${FIELDS},expand.lead.website,expand.lead.category,expand.lead.address`;
const AUTO_REPLY_WINDOW_MS = 5 * 60_000;
const SENDS_PER_REQUEST = 500;
const MAX_LEADS_PER_FILTER = 100;

export type BoxQuery = { account: AccountFilter; channel: ChannelFilter; cursor: BoxCursor | null; q?: string; scope?: BoxScope | null; /** Solo Inbox de dueño/admin: "all" o el id de un vendedor que compartió. */ seller?: string };

/** El vendedor no puede pedir ver todo el negocio: la ruta lo convierte en 403. */
export class BoxForbiddenError extends Error {}

const toAccount = (row: Row): BoxAccount => (row.account === "own" ? "own" : "business");
const iso = (value: string | undefined) => fromPbDate(value) ?? "";

function toContact(row: Row): LeadContact {
  return {
    id: row.id, leadId: row.lead, leadName: row.expand?.lead?.name ?? "", channel: normalizeChannel(row.channel), message: row.message ?? "",
    status: row.status as LeadContact["status"], notes: row.notes ?? "", contactedAt: iso(row.contacted_at), created: iso(row.created),
  };
}

/** Rol efectivo del scope para las reglas de cuentas: sin `role` es el dueño. */
const roleOf = (scope: BusinessScope): BoxRole => scope.role ?? "owner";

async function access(scope: BusinessScope, requested: AccountFilter) {
  const role = roleOf(scope);
  // Solo el vendedor depende del toggle del dueño; los demás no leen la configuración.
  const sellerBusinessEnabled = role === "seller" && scope.businessId ? await readSellerChannels(scope.businessId).then((value) => value.gmail || value.whatsapp) : false;
  return { role, ...resolveAccountAccess({ role, sellerBusinessEnabled, requested }) };
}

/**
 * Corre la consulta con el filtro de cuenta; mientras la migración de lead_contacts.account no esté aplicada PocketBase responde 400 a ese filtro:
 * "business"/"all" se reintentan sin él (todo lo anterior salió por la cuenta del negocio) y "own" queda vacío.
 */
async function withAccount<T>(account: AccountFilter, clause: string, empty: T, run: (clause: string) => Promise<T>): Promise<{ value: T; accountReady: boolean }> {
  if (!clause) return { value: await run(""), accountReady: true };
  try {
    return { value: await run(clause), accountReady: true };
  } catch (error) {
    if (!(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
    return { value: account === "own" ? empty : await run(""), accountReady: false };
  }
}

const leadInfo = (row: Row): InboxLead => {
  const lead = row.expand?.lead;
  return { phone: lead?.phone ?? "", email: lead?.email ?? "", website: lead?.website ?? "", category: lead?.category ?? "", address: lead?.address ?? "" };
};

const listUrl = (params: Record<string, string>) => `/api/collections/lead_contacts/records?${new URLSearchParams(params)}`;

export async function listInbox(scope: BusinessScope, query: BoxQuery): Promise<BoxPage<InboxItem>> {
  const { role, account, options } = await access(scope, query.account);
  const actorId = scopeActorId(scope);
  const channelFilter = channelClause(query.channel);
  const manager = role === "owner" || role === "admin";
  // Dueño/admin: de las cuentas personales de vendedores solo entra lo de quienes compartieron (leído fresco: revocar corta el acceso al instante).
  const sharers = manager ? await listSharedSellers(scope.businessId) : [];
  const sellerFilter = manager ? query.seller ?? "all" : "all";
  const accountFilterClause = manager ? managerInboxClause(sharers.map((seller) => seller.id), sellerFilter, quote) : accountClause(account, role, actorId, quote);

  const run = (clause: string) => withScope(scope, async (f) => {
    const parts = [f.contact, `status = "replied"`, channelFilter, clause, query.cursor ? cursorClause(query.cursor, quote, toPbDate) : ""].filter(Boolean);
    const replies = (await pocketBaseFetch<List<Row>>(listUrl({ filter: parts.join(" && "), sort: "-contacted_at,-id", perPage: String(BOX_SCAN_ROWS), skipTotal: "1", expand: "lead", fields: INBOX_FIELDS }))).items;
    if (!replies.length) return { replies, sends: [] as SendRow[] };
    // Envíos de esos mismos leads para medir el tiempo hasta la respuesta (las automáticas no cuentan).
    const leadIds = [...new Set(replies.map((row) => row.lead))].slice(0, MAX_LEADS_PER_FILTER);
    const oldest = Math.min(...replies.map((row) => Date.parse(iso(row.contacted_at)))) - AUTO_REPLY_WINDOW_MS;
    const sends = (await pocketBaseFetch<List<SendRow>>(listUrl({
      filter: `${f.contact} && status = "contacted" && contacted_at >= ${quote(toPbDate(new Date(oldest)))} && (${leadIds.map((id) => `lead = ${quote(id)}`).join(" || ")})`,
      sort: "-contacted_at", perPage: String(SENDS_PER_REQUEST), page: "1", skipTotal: "1", fields: "id,lead,contacted_at",
    }))).items;
    return { replies, sends };
  });

  const { value, accountReady } = await withAccount(manager ? "all" : account, accountFilterClause, { replies: [] as Row[], sends: [] as SendRow[] }, run);
  const contacts = value.replies.map((row) => ({ row, contact: toContact(row) }));
  const summary = summarizeReplies([
    ...contacts.map(({ contact }) => ({ id: contact.id, leadId: contact.leadId, status: contact.status, contactedAt: contact.contactedAt })),
    ...value.sends.map((row) => ({ id: row.id, leadId: row.lead, status: "contacted", contactedAt: iso(row.contacted_at) })),
  ]);
  const { picked, nextCursor } = pickConversations(contacts.map(({ contact }) => contact), summary.automaticIds, BOX_PAGE_SIZE, BOX_SCAN_ROWS);
  const byId = new Map(contacts.map(({ row, contact }) => [contact.id, row]));
  const sharerById = new Map(sharers.map((seller) => [seller.id, seller]));
  const items = picked.map((contact): InboxItem => {
    const row = byId.get(contact.id)!;
    const own = toAccount(row) === "own";
    // Chat de OTRO miembro (solo llega a dueño/admin, y solo de quienes compartieron): se rotula con su nombre y si se puede tomar el control.
    const shared = manager && own ? sharerById.get(row.sender ?? "") : undefined;
    return {
      key: contact.id, contact, account: toAccount(row), preview: previewOf(replyText(contact)),
      ...(own && row.sender ? { senderId: row.sender } : {}),
      ...(shared ? { seller: { id: shared.id, name: shared.name, canManage: shared.level === "manage" } } : {}),
      lead: leadInfo(row),
    };
  });
  return {
    businessId: scope.businessId, items, nextCursor: nextCursor ? encodeBoxCursor(nextCursor) : null, accountOptions: options, account, accountReady, emailSync: false,
    ...(manager ? { sellers: sharers, seller: sellerFilter } : {}),
  };
}

export async function listOutbox(scope: BusinessScope, query: BoxQuery): Promise<BoxPage<OutboxItem>> {
  const { role, account, options } = await access(scope, query.account);
  const actorId = scopeActorId(scope);
  const q = normalizeQuery(query.q);
  // Dueño y admin alternan Todos (default) / Personal; el vendedor solo ve lo suyo y no puede pedir "all".
  const canToggle = role === "owner" || role === "admin";
  if (!canToggle && query.scope === "all") throw new BoxForbiddenError();
  const appliedScope: BoxScope = canToggle && query.scope === "mine" ? "mine" : "all";

  const run = (clause: string) => withScope(scope, async (f) => {
    const parts = [
      f.contact, `status = "contacted"`, `message != ""`, channelClause(query.channel), clause,
      q ? `(${searchFilter(q, ["message"], quote)} || lead.name ~ ${quote(q)})` : "",
      query.cursor ? cursorClause(query.cursor, quote, toPbDate) : "",
    ].filter(Boolean);
    return (await pocketBaseFetch<List<Row>>(listUrl({ filter: parts.join(" && "), sort: "-contacted_at,-id", perPage: String(BOX_PAGE_SIZE + 1), skipTotal: "1", fields: FIELDS, expand: "lead" }))).items;
  });

  let value: Row[];
  let accountReady = true;
  if (appliedScope === "mine") {
    // Sin la migración de `author` PocketBase responde 400 al filtrar: se reintenta con la regla por cuenta personal; sin `sender` tampoco, queda vacío.
    try {
      value = await run(mineClause(role, actorId, quote));
    } catch (error) {
      if (!(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
      accountReady = false;
      value = await run(mineClause(role, actorId, quote, true)).catch((retry) => {
        if (retry instanceof PocketBaseRequestError && retry.status === 400) return [] as Row[];
        throw retry;
      });
    }
  } else {
    ({ value, accountReady } = await withAccount(account, accountClause(account, role, actorId, quote), [] as Row[], run));
  }
  const page = value.slice(0, BOX_PAGE_SIZE);
  const last = page[page.length - 1];
  // Autor de cada mensaje en una sola consulta (solo dueño/admin). Sin autor guardado: la cuenta personal ("sender") o, si no, el dueño del negocio.
  let authors = new Map<string, FeedAuthor>();
  const authorOf = (row: Row) => row.author || (row.account === "own" ? row.sender : "") || scope.userId;
  if (canToggle) {
    const { resolveAuthors } = await import("@/lib/server/teams/authors");
    authors = await resolveAuthors(page.map(authorOf), actorId);
  }
  const items = page.map((row): OutboxItem => {
    const channel = normalizeChannel(row.channel) as BoxChannel;
    const split = channel === "email" ? splitEmailLog(row.message ?? "") : { subject: "", text: (row.message ?? "").trim() };
    const lead = row.expand?.lead;
    return {
      id: row.id, leadId: row.lead, leadName: lead?.name ?? "", to: (channel === "email" ? lead?.email : lead?.phone) ?? "", channel, account: toAccount(row), at: iso(row.contacted_at),
      subject: split.subject, text: split.text, ...(canToggle ? { author: authors.get(authorOf(row)) } : {}),
    };
  });
  const nextCursor = value.length > BOX_PAGE_SIZE && last ? encodeBoxCursor({ at: iso(last.contacted_at), id: last.id }) : null;
  return { businessId: scope.businessId, items, nextCursor, accountOptions: options, account, accountReady, scope: canToggle ? appliedScope : undefined, canToggleScope: canToggle };
}
