import "server-only";
import { TEMPLATE_LIMITS, type ProposalTemplate, type TemplateChannel, type TemplateInput } from "@/lib/proposal-templates";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { isRecordId, pbToIso, quote } from "@/lib/server/workspace/mapping";

// Plantillas de propuestas por negocio (colección proposal_templates, migración 1796520000). Solo el servidor (superuser) lee y escribe:
// cada consulta filtra por user + business, y las mutaciones verifican la propiedad antes del PATCH/DELETE.

/** La colección no existe todavía (migración sin aplicar) o PocketBase no responde: la API contesta 503 templates_unavailable. */
export class TemplatesUnavailableError extends Error {
  constructor() {
    super("proposal templates unavailable");
    this.name = "TemplatesUnavailableError";
  }
}

type Row = { id: string; user?: string; business?: string; channel?: string; name?: string; subject?: string; body?: string; created?: string; updated?: string };

const COLLECTION = "/api/collections/proposal_templates/records";
const recordPath = (id: string) => `${COLLECTION}/${encodeURIComponent(id)}`;
const SELECT = "id,business,channel,name,subject,body,created,updated";

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

function toTemplate(row: Row): ProposalTemplate {
  const channel: TemplateChannel = row.channel === "gmail" ? "gmail" : "whatsapp";
  return {
    id: row.id,
    businessId: text(row.business, 15),
    channel,
    name: text(row.name, TEMPLATE_LIMITS.name),
    subject: channel === "gmail" ? text(row.subject, TEMPLATE_LIMITS.subject) : "",
    body: text(row.body, channel === "gmail" ? TEMPLATE_LIMITS.gmailBody : TEMPLATE_LIMITS.whatsappBody),
    created: pbToIso(row.created),
    updated: pbToIso(row.updated),
  };
}

/** Errores de PocketBase → TemplatesUnavailableError (404 colección inexistente, 400 esquema, 5xx/red). */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 404 && /collection/i.test(error.detail)) throw new TemplatesUnavailableError();
    if (error instanceof PocketBaseRequestError && error.status !== 404) throw new TemplatesUnavailableError();
    throw error;
  }
}

const ownBusiness = (userId: string, businessId: string) => `user = ${quote(userId)} && business = ${quote(businessId)}`;

/** Plantillas del negocio, más recientes primero. Opcionalmente de un solo canal. */
export async function listTemplates(userId: string, businessId: string, channel?: TemplateChannel): Promise<ProposalTemplate[]> {
  if (!isRecordId(userId) || !isRecordId(businessId)) return [];
  return guarded(async () => {
    const filter = `${ownBusiness(userId, businessId)}${channel ? ` && channel = ${quote(channel)}` : ""}`;
    const params = new URLSearchParams({ filter, sort: "-updated", perPage: String(TEMPLATE_LIMITS.perBusiness), skipTotal: "1", fields: SELECT });
    const list = await pocketBaseFetch<{ items: Row[] }>(`${COLLECTION}?${params}`);
    return list.items.map(toTemplate);
  });
}

async function findOwn(userId: string, id: string): Promise<Row | null> {
  if (!isRecordId(id)) return null;
  const params = new URLSearchParams({ filter: `user = ${quote(userId)} && id = ${quote(id)}`, perPage: "1", skipTotal: "1", fields: SELECT });
  const list = await pocketBaseFetch<{ items: Row[] }>(`${COLLECTION}?${params}`);
  return list.items[0] ?? null;
}

export type TemplateOutcome<T> = { ok: true; value: T } | { ok: false; status: number; code: string };
const fail = (status: number, code: string): { ok: false; status: number; code: string } => ({ ok: false, status, code });

/** Crea una plantilla en el negocio indicado (el activo, ya verificado por la ruta). Tope por negocio. */
export async function createTemplate(userId: string, businessId: string, input: TemplateInput): Promise<TemplateOutcome<ProposalTemplate>> {
  return guarded(async () => {
    const existing = await pocketBaseFetch<{ items: { id: string }[] }>(`${COLLECTION}?${new URLSearchParams({ filter: ownBusiness(userId, businessId), perPage: String(TEMPLATE_LIMITS.perBusiness), skipTotal: "1", fields: "id" })}`);
    if (existing.items.length >= TEMPLATE_LIMITS.perBusiness) return fail(409, "limit_reached");
    const row = await pocketBaseFetch<Row>(COLLECTION, { method: "POST", body: JSON.stringify({ user: userId, business: businessId, channel: input.channel, name: input.name, subject: input.subject, body: input.body }) });
    return { ok: true as const, value: toTemplate(row) };
  });
}

export async function getTemplate(userId: string, id: string): Promise<ProposalTemplate | null> {
  return guarded(async () => {
    const row = await findOwn(userId, id);
    return row ? toTemplate(row) : null;
  });
}

export async function patchTemplate(userId: string, id: string, patch: Partial<Pick<TemplateInput, "name" | "subject" | "body">>): Promise<ProposalTemplate | null> {
  return guarded(async () => {
    if (!(await findOwn(userId, id))) return null;
    return toTemplate(await pocketBaseFetch<Row>(recordPath(id), { method: "PATCH", body: JSON.stringify(patch) }));
  });
}

export async function deleteTemplate(userId: string, id: string): Promise<boolean> {
  return guarded(async () => {
    if (!(await findOwn(userId, id))) return false;
    await pocketBaseFetch(recordPath(id), { method: "DELETE" });
    return true;
  });
}
