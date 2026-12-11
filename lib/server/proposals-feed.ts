import type { Proposal, ProposalFeedItem, ProposalFeedKind, ProposalFeedPage } from "@/lib/workspace/types";
import type { ScheduledStatus } from "@/lib/server/scheduled-messages";

// Feed unificado del subsidebar de /propuestas: propuestas (de /explorar o borradores de Leadtita) + mensajes que Leadtita dejó programados.
// Paginado por cursor sobre (created desc, key desc): cada origen trae a lo sumo pageSize+1 ítems posteriores al cursor (una consulta
// cada uno, en paralelo), se unen y se cortan en pageSize. totalItems solo en la primera página (una cuenta por origen).
// Solo `import type` arriba: el selfcheck corre con `node` plano. Los adaptadores reales se cargan con import() dentro de cada `load`.
// Para sumar un origen nuevo: agregar un FeedSource a la lista de listProposalFeed.

export const FEED_PAGE_SIZE = 50;
export const FEED_QUERY_MAX = 100;

/** `createdBy`: vendedor del equipo; solo ve las propuestas que él creó y ningún mensaje programado del dueño. */
export type FeedOptions = {
  campaignId?: string; businessId?: string; q?: string; createdBy?: string;
  /** Dueño/admin con "Personal": solo lo propio. `includeUnowned` (dueño) suma lo sin autor guardado (anterior a created_by / sender). */
  mine?: { actorId: string; includeUnowned: boolean };
  /** Canal de mensajería (propuestas usan "gmail" para el correo). */
  channel?: "whatsapp" | "gmail";
};
export type FeedCursor = { date: string; key: string };
export type SourcePageRequest = { cursor: FeedCursor | null; limit: number; withTotal: boolean };
export type SourcePage = { items: ProposalFeedItem[]; total: number };

export type FeedSource = {
  kind: ProposalFeedKind;
  /** false = no se consulta con estos filtros. */
  enabled(opts: FeedOptions): boolean;
  /** Ítems del usuario con (date, key) estrictamente después del cursor, en orden del feed, a lo sumo `limit`. `total` = cuenta con los filtros (sin cursor). */
  load(userId: string, opts: FeedOptions, page: SourcePageRequest): Promise<SourcePage>;
  /** true = si falla, se registra y el feed sigue sin sus ítems; false = el error sube. */
  optional?: boolean;
};

const KEY = /^(proposal|scheduled):[a-zA-Z0-9]{1,15}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export function proposalToFeedItem(p: Proposal, authorId = ""): ProposalFeedItem {
  return {
    ...(authorId ? { authorId } : {}),
    key: `proposal:${p.id}`,
    kind: "proposal",
    source: p.source === "leadtita" ? "leadtita" : "proposal",
    id: p.id,
    channel: p.channel,
    leadName: p.leadName,
    to: p.to,
    subject: p.subject,
    body: p.body,
    status: p.status,
    error: p.error,
    sendAt: "",
    sentAt: p.sentAt,
    date: p.created,
  };
}

/** Fila de scheduled_messages ya convertida a ISO. */
export type ScheduledFeedRow = { id: string; channel: "email" | "whatsapp"; leadName: string; recipient: string; subject: string; body: string; sendAt: string; status: ScheduledStatus; error: string; sentAt: string; created: string };

export function scheduledToFeedItem(m: ScheduledFeedRow, authorId = ""): ProposalFeedItem {
  return {
    ...(authorId ? { authorId } : {}),
    key: `scheduled:${m.id}`,
    kind: "scheduled",
    source: "leadtita",
    id: m.id,
    channel: m.channel === "email" ? "gmail" : "whatsapp",
    leadName: m.leadName,
    to: m.recipient,
    subject: m.subject,
    body: m.body,
    status: m.status,
    error: m.error,
    sendAt: m.sendAt,
    sentAt: m.sentAt,
    date: m.created,
  };
}

const time = (iso: string) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? -Infinity : t;
};

/** Orden del feed: fecha desc (sin fecha válida al final), desempate por key desc. */
export function compareFeed(a: Pick<ProposalFeedItem, "date" | "key">, b: Pick<ProposalFeedItem, "date" | "key">): number {
  const ta = time(a.date);
  const tb = time(b.date);
  if (ta !== tb) return tb > ta ? 1 : -1;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

/** Une listas: claves únicas (gana la primera), orden del feed, corta en `limit`. */
export function mergeFeed(lists: ProposalFeedItem[][], limit: number): ProposalFeedItem[] {
  const seen = new Set<string>();
  const rows: ProposalFeedItem[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      rows.push(item);
    }
  }
  return rows.sort(compareFeed).slice(0, Math.max(0, limit));
}

export function encodeCursor(item: Pick<ProposalFeedItem, "date" | "key">): string {
  return Buffer.from(JSON.stringify({ d: item.date, k: item.key })).toString("base64url");
}

/** null si el token no es un cursor válido. */
export function decodeCursor(token: string): FeedCursor | null {
  if (token.length > 200) return null;
  try {
    const value = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as { d?: unknown; k?: unknown };
    if (typeof value.d !== "string" || typeof value.k !== "string" || !ISO.test(value.d) || !KEY.test(value.k) || Number.isNaN(Date.parse(value.d))) return null;
    return { date: value.d, key: value.k };
  } catch {
    return null;
  }
}

/**
 * Texto de búsqueda normalizado: sin control chars, sin barra invertida ni comillas (el lexer de filtros de PocketBase no
 * desescapa igual que JSON.stringify: un q terminado en "\\" correría el límite del string), recortado y acotado; "" = sin búsqueda.
 */
export function normalizeQuery(value: string | null | undefined): string {
  return (value ?? "").replace(/[\u0000-\u001f\u007f\\"']/g, " ").replace(/\s+/g, " ").trim().slice(0, FEED_QUERY_MAX).trim();
}

/**
 * Filtro PocketBase de los registros de `kind` posteriores al cursor en el orden (created desc, key desc).
 * `quote` escapa literales; `toPb` convierte ISO al formato de fecha de PocketBase.
 */
export function cursorFilter(kind: ProposalFeedKind, cursor: FeedCursor, quote: (value: string) => string, toPb: (iso: string) => string): string {
  const [cursorKind, cursorId] = cursor.key.split(":") as [ProposalFeedKind, string];
  const at = quote(toPb(cursor.date));
  // Misma fecha: las keys de un kind menor van después (key desc); las de un kind mayor ya salieron.
  if (kind < cursorKind) return `created <= ${at}`;
  if (kind > cursorKind) return `created < ${at}`;
  return `(created < ${at} || (created = ${at} && id < ${quote(cursorId)}))`;
}

/** Filtro de búsqueda "contiene" (PocketBase `~`) sobre varios campos. Vuelve a normalizar q: nunca llega una barra invertida ni comillas. */
export function searchFilter(q: string, fields: string[], quote: (value: string) => string): string {
  const safe = normalizeQuery(q);
  return `(${fields.map((field) => `${field} ~ ${quote(safe)}`).join(" || ")})`;
}

type Quote = (value: string) => string;

/** Filtro PocketBase de proposals: siempre empieza por el usuario de la sesión; q solo agrega un grupo OR entre paréntesis. */
export function proposalsFilter(userId: string, opts: FeedOptions, cursor: FeedCursor | null, quote: Quote, toPb: (iso: string) => string): string {
  const parts = [`user = ${quote(userId)}`];
  if (opts.campaignId) parts.push(`campaign = ${quote(opts.campaignId)}`);
  if (opts.businessId) parts.push(`business = ${quote(opts.businessId)}`);
  if (opts.createdBy) parts.push(`created_by = ${quote(opts.createdBy)}`);
  if (opts.mine) parts.push(opts.mine.includeUnowned ? `(created_by = ${quote(opts.mine.actorId)} || created_by = "")` : `created_by = ${quote(opts.mine.actorId)}`);
  if (opts.channel) parts.push(`channel = ${quote(opts.channel)}`);
  if (opts.q && normalizeQuery(opts.q)) parts.push(searchFilter(opts.q, ["lead_name", "to", "subject", "body"], quote));
  if (cursor) parts.push(cursorFilter("proposal", cursor, quote, toPb));
  return parts.join(" && ");
}

/**
 * Filtro PocketBase de scheduled_messages del usuario de la sesión. Con businessId, solo los del negocio (scheduled_messages.business,
 * migración 1796300000); `withBusiness = false` es el reintento mientras esa migración no esté aplicada.
 */
export function scheduledFilter(userId: string, opts: FeedOptions, cursor: FeedCursor | null, quote: Quote, toPb: (iso: string) => string, withBusiness = true): string {
  const parts = [`user = ${quote(userId)}`];
  if (withBusiness && opts.businessId) parts.push(`business = ${quote(opts.businessId)}`);
  if (opts.mine) parts.push(opts.mine.includeUnowned ? `(sender = ${quote(opts.mine.actorId)} || sender = "")` : `sender = ${quote(opts.mine.actorId)}`);
  if (opts.channel) parts.push(`channel = ${quote(opts.channel === "gmail" ? "email" : opts.channel)}`);
  if (opts.q && normalizeQuery(opts.q)) parts.push(searchFilter(opts.q, ["lead_name", "recipient", "subject", "body"], quote));
  if (cursor) parts.push(cursorFilter("scheduled", cursor, quote, toPb));
  return parts.join(" && ");
}

/** Consulta en paralelo los orígenes habilitados (una consulta cada uno) y arma una página del feed. */
export function createProposalFeed(sources: FeedSource[], pageSize: number = FEED_PAGE_SIZE) {
  return async (userId: string, opts: FeedOptions, cursor: FeedCursor | null = null): Promise<Omit<ProposalFeedPage, "proposals">> => {
    const request: SourcePageRequest = { cursor, limit: pageSize + 1, withTotal: !cursor };
    const pages = await Promise.all(
      sources
        .filter((s) => s.enabled(opts))
        .map((s) =>
          s.optional
            ? s.load(userId, opts, request).catch((error: unknown): SourcePage => {
                console.error(`Proposal feed source ${s.kind} failed`, error instanceof Error ? error.name : "unknown");
                return { items: [], total: 0 };
              })
            : s.load(userId, opts, request),
        ),
    );
    const merged = mergeFeed(pages.map((page) => page.items), pageSize + 1);
    const items = merged.slice(0, pageSize);
    const last = items[items.length - 1];
    return {
      items,
      totalItems: cursor ? null : pages.reduce((sum, page) => sum + page.total, 0),
      nextCursor: merged.length > pageSize && last ? encodeCursor(last) : null,
    };
  };
}

type List<T> = { items: T[]; totalItems?: number };
const listParams = (filter: string, page: SourcePageRequest) => new URLSearchParams({
  filter, sort: "-created,-id", perPage: String(page.limit), page: "1", skipTotal: page.withTotal ? "0" : "1",
});

/** Propuestas del usuario; `onLoad` recibe las Proposal crudas (la ruta las devuelve sin consultar de nuevo). */
export function createProposalSource(onLoad?: (proposals: Proposal[]) => void): FeedSource {
  return {
    kind: "proposal",
    enabled: () => true,
    async load(userId, opts, page) {
      const [{ pocketBaseFetch }, { quote, isoToPb, toProposal }] = await Promise.all([import("@/lib/server/pocketbase"), import("@/lib/server/workspace/mapping")]);
      const filter = proposalsFilter(userId, opts, page.cursor, quote, isoToPb);
      const list = await pocketBaseFetch<List<Parameters<typeof toProposal>[0]>>(`/api/collections/proposals/records?${listParams(filter, page)}`);
      const proposals = list.items.map(toProposal);
      onLoad?.(proposals);
      return { items: list.items.map((row, index) => proposalToFeedItem(proposals[index], (row as { created_by?: string }).created_by ?? "")), total: list.totalItems ?? 0 };
    },
  };
}

type ScheduledRow = { sender?: string; id: string; channel: "email" | "whatsapp"; lead_name?: string; recipient?: string; subject?: string; body?: string; send_at?: string; status: ScheduledStatus; error?: string; sent_at?: string; created?: string };

/** Mensajes programados desde Leadtita del negocio del feed (scheduled_messages, sin corte de fecha). Sin campaña: con una campaña elegida no aplica. */
export const scheduledSource: FeedSource = {
  kind: "scheduled",
  optional: true,
  enabled: (opts) => !opts.campaignId && !opts.createdBy,
  async load(userId, opts, page) {
    const [{ pocketBaseFetch, PocketBaseRequestError }, { quote, isoToPb, pbToIso }] = await Promise.all([import("@/lib/server/pocketbase"), import("@/lib/server/workspace/mapping")]);
    const fetchPage = (withBusiness: boolean) => pocketBaseFetch<List<ScheduledRow>>(`/api/collections/scheduled_messages/records?${listParams(scheduledFilter(userId, opts, page.cursor, quote, isoToPb, withBusiness), page)}`);
    // Sin la migración PocketBase responde 400 al filtrar por business: se reintenta con el comportamiento previo (todos los del usuario).
    const list = await fetchPage(true).catch((error: unknown) => {
      if (opts.businessId && error instanceof PocketBaseRequestError && error.status === 400) return fetchPage(false);
      throw error;
    });
    const items = list.items.map((row) => scheduledToFeedItem({
      id: row.id, channel: row.channel, leadName: row.lead_name ?? "", recipient: row.recipient ?? "", subject: row.subject ?? "", body: row.body ?? "",
      sendAt: pbToIso(row.send_at), status: row.status, error: row.error ?? "", sentAt: pbToIso(row.sent_at), created: pbToIso(row.created),
    }, row.sender ?? ""));
    return { items, total: list.totalItems ?? 0 };
  },
};

/** GET /api/proposals: una página del feed + las Proposal de esa página (para editar/enviar). */
export async function listProposalFeed(userId: string, opts: FeedOptions & { businessId: string }, cursor: FeedCursor | null = null, viewer?: { actorId: string; showAuthors: boolean }): Promise<ProposalFeedPage> {
  const loaded = new Map<string, Proposal>();
  const page = await createProposalFeed([createProposalSource((list) => list.forEach((p) => loaded.set(p.id, p))), scheduledSource])(userId, opts, cursor);
  // Solo las propuestas que entraron en la página (la fuente trae una de más para saber si hay siguiente).
  // Autor de cada ítem en una sola consulta (dueño/admin); los registros sin autor guardado son del dueño (`userId`).
  if (viewer?.showAuthors) {
    const { resolveAuthors } = await import("@/lib/server/teams/authors");
    const authors = await resolveAuthors(page.items.map((item) => item.authorId || userId), viewer.actorId);
    page.items = page.items.map((item): ProposalFeedItem => ({ ...item, author: authors.get(item.authorId || userId) }));
  }
  page.items = page.items.map(({ authorId: _drop, ...item }) => { void _drop; return item; });
  const proposals = page.items.flatMap((item) => (item.kind === "proposal" && loaded.has(item.id) ? [loaded.get(item.id)!] : []));
  return { proposals, ...page };
}
