import "server-only";
import { fromPbDate, normalizeChannel, summarizeReplies, toPbDate, type LeadContact } from "@/lib/lead-suite";
import { replyText, splitEmailLog } from "@/lib/lead-thread";
import {
  BOX_PAGE_SIZE, BOX_SCAN_ROWS, accountClause, channelClause, cursorClause, encodeBoxCursor, pickConversations, previewOf, resolveAccountAccess,
  type AccountFilter, type BoxAccount, type BoxChannel, type BoxCursor, type BoxPage, type BoxRole, type ChannelFilter, type InboxItem, type OutboxItem,
} from "@/lib/message-boxes";
import { withScope, scopeActorId, type BusinessScope } from "@/lib/server/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { normalizeQuery, searchFilter } from "@/lib/server/proposals-feed";
import { readSellerChannels } from "@/lib/server/teams/send-accounts";

// Casos de uso de Inbox y Outbox de "Mis propuestas". Leen lead_contacts con el MISMO alcance que Lead Suite (withScope: dueño y admin ven el negocio,
// el vendedor solo los leads de sus lotes) y le suman el filtro de cuenta (lib/message-boxes.ts). Nada se escribe acá.
//
// Inbox: respuestas de leads ("replied") sin las automáticas (regla de 2 minutos), una conversación por lead. Hoy solo entran por WhatsApp (callback del worker);
// el correo no se lee: Gmail tiene solo el permiso gmail.send (leerlo pediría gmail.readonly, un permiso restringido de Google).

type List<T> = { items: T[] };
type Row = {
  id: string; lead: string; channel: string; message?: string; status: string; notes?: string; contacted_at: string; created: string;
  account?: string; sender?: string; expand?: { lead?: { name?: string } };
};
type SendRow = { id: string; lead: string; contacted_at: string };

const quote = (value: string) => JSON.stringify(value);
const FIELDS = "id,lead,channel,message,status,notes,contacted_at,created,account,sender,expand.lead.name";
const AUTO_REPLY_WINDOW_MS = 5 * 60_000;
const SENDS_PER_REQUEST = 500;
const MAX_LEADS_PER_FILTER = 100;

export type BoxQuery = { account: AccountFilter; channel: ChannelFilter; cursor: BoxCursor | null; q?: string };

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

const listUrl = (params: Record<string, string>) => `/api/collections/lead_contacts/records?${new URLSearchParams(params)}`;

export async function listInbox(scope: BusinessScope, query: BoxQuery): Promise<BoxPage<InboxItem>> {
  const { role, account, options } = await access(scope, query.account);
  const actorId = scopeActorId(scope);
  const channelFilter = channelClause(query.channel);

  const run = (clause: string) => withScope(scope, async (f) => {
    const parts = [f.contact, `status = "replied"`, channelFilter, clause, query.cursor ? cursorClause(query.cursor, quote, toPbDate) : ""].filter(Boolean);
    const replies = (await pocketBaseFetch<List<Row>>(listUrl({ filter: parts.join(" && "), sort: "-contacted_at,-id", perPage: String(BOX_SCAN_ROWS), skipTotal: "1", fields: FIELDS }))).items;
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

  const { value, accountReady } = await withAccount(account, accountClause(account, role, actorId, quote), { replies: [] as Row[], sends: [] as SendRow[] }, run);
  const contacts = value.replies.map((row) => ({ row, contact: toContact(row) }));
  const summary = summarizeReplies([
    ...contacts.map(({ contact }) => ({ id: contact.id, leadId: contact.leadId, status: contact.status, contactedAt: contact.contactedAt })),
    ...value.sends.map((row) => ({ id: row.id, leadId: row.lead, status: "contacted", contactedAt: iso(row.contacted_at) })),
  ]);
  const { picked, nextCursor } = pickConversations(contacts.map(({ contact }) => contact), summary.automaticIds, BOX_PAGE_SIZE, BOX_SCAN_ROWS);
  const byId = new Map(contacts.map(({ row, contact }) => [contact.id, row]));
  const items = picked.map((contact): InboxItem => ({ key: contact.id, contact, account: toAccount(byId.get(contact.id)!), preview: previewOf(replyText(contact)) }));
  return { businessId: scope.businessId, items, nextCursor: nextCursor ? encodeBoxCursor(nextCursor) : null, accountOptions: options, account, accountReady, emailSync: false };
}

export async function listOutbox(scope: BusinessScope, query: BoxQuery): Promise<BoxPage<OutboxItem>> {
  const { role, account, options } = await access(scope, query.account);
  const actorId = scopeActorId(scope);
  const q = normalizeQuery(query.q);

  const run = (clause: string) => withScope(scope, async (f) => {
    const parts = [
      f.contact, `status = "contacted"`, `message != ""`, channelClause(query.channel), clause,
      q ? `(${searchFilter(q, ["message"], quote)} || lead.name ~ ${quote(q)})` : "",
      query.cursor ? cursorClause(query.cursor, quote, toPbDate) : "",
    ].filter(Boolean);
    return (await pocketBaseFetch<List<Row>>(listUrl({ filter: parts.join(" && "), sort: "-contacted_at,-id", perPage: String(BOX_PAGE_SIZE + 1), skipTotal: "1", fields: FIELDS }))).items;
  });

  const { value, accountReady } = await withAccount(account, accountClause(account, role, actorId, quote), [] as Row[], run);
  const page = value.slice(0, BOX_PAGE_SIZE);
  const last = page[page.length - 1];
  const items = page.map((row): OutboxItem => {
    const channel = normalizeChannel(row.channel) as BoxChannel;
    const split = channel === "email" ? splitEmailLog(row.message ?? "") : { subject: "", text: (row.message ?? "").trim() };
    return { id: row.id, leadId: row.lead, leadName: row.expand?.lead?.name ?? "", channel, account: toAccount(row), at: iso(row.contacted_at), subject: split.subject, text: split.text };
  });
  const nextCursor = value.length > BOX_PAGE_SIZE && last ? encodeBoxCursor({ at: iso(last.contacted_at), id: last.id }) : null;
  return { businessId: scope.businessId, items, nextCursor, accountOptions: options, account, accountReady };
}
