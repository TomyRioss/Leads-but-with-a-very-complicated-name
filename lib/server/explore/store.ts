import { createHash, randomBytes } from "node:crypto";
import { EXPLORE_PROPOSAL_COUNT, type ExploreInput, type ExploreLead, type ExploreRun } from "@/lib/explore/types";
import { restoreLeadText } from "@/lib/explore/mask";
import { createLeadRecords, pocketBaseFetch } from "@/lib/server/pocketbase";
import { bodyLimit, businessRecord, campaignRecord, proposalRecord } from "@/lib/server/workspace/mapping";
import { createBusinessForRun, createCampaign, createProposal, findBusinessIdForRun, listProposals, patchProposal } from "@/lib/server/workspace/repository";
import { getBusinessQuota } from "@/lib/server/workspace/business-limit";
import { parseLeaseTime } from "@/lib/server/explore/dedupe";
import { ensureActiveBusiness, setActiveBusiness } from "@/lib/server/workspace/active";
import { logTeamActivity } from "@/lib/server/teams/activity";

// Adaptador PocketBase de landing_runs (flujo público /explorar). Colección solo superuser: reglas en null.
const COLLECTION = "landing_runs";
const IP_SALT = "leadta-explore-ip-v1";

type RunRecord = {
  id: string;
  input: ExploreInput;
  campaign_id?: string;
  product?: ExploreRun["product"];
  competitors?: ExploreRun["competitors"];
  campaigns?: ExploreRun["campaigns"];
  leads?: ExploreRun["leads"];
  proposals?: ExploreRun["proposals"];
  claimed_by?: string; // dueño: se fija al arrancar con sesión o al reclamar
  claimed_at?: string; // vacío hasta que el workspace se crea
  // Step lease (optional fields: absent until the migration is applied; PocketBase ignores them on write then).
  running_step?: string;
  running_since?: string;
};

/** Step currently being computed for the run, if any (may be stale: check with hasLiveLease). */
export type RunLease = { running_step?: string; running_since?: string };

type List<T> = { items: T[]; totalItems?: number };

const quote = (value: string) => JSON.stringify(value);
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const listPath = (params: Record<string, string>) => `/api/collections/${COLLECTION}/records?${new URLSearchParams(params)}`;

export function hashIp(ip: string): string {
  return sha256(`${IP_SALT}:${ip}`);
}

async function findRecord(token: string): Promise<RunRecord | null> {
  if (!token) return null;
  const list = await pocketBaseFetch<List<RunRecord>>(listPath({ filter: `token_hash = ${quote(sha256(token))}`, perPage: "1", skipTotal: "1" }));
  return list.items[0] ?? null;
}

/** `ownerId`: corrida arrancada con sesión; queda ligada a esa cuenta y solo ella la reclama. */
export async function createRun(input: ExploreInput, ipHash: string, ownerId = ""): Promise<{ token: string }> {
  const token = randomBytes(32).toString("base64url");
  await pocketBaseFetch(`/api/collections/${COLLECTION}/records`, {
    method: "POST",
    body: JSON.stringify({ token_hash: sha256(token), ip_hash: ipHash, input, campaign_id: "", ...(ownerId ? { claimed_by: ownerId } : {}) }),
  });
  return { token };
}

export async function getRun(token: string): Promise<ExploreRun | null> {
  return (await getRunState(token))?.run ?? null;
}

/** Run plus its record id and step lease, in one read. */
export async function getRunState(token: string): Promise<{ id: string; run: ExploreRun; lease: RunLease } | null> {
  const record = await findRecord(token);
  if (!record) return null;
  return { id: record.id, run: toRun(token, record), lease: { running_step: record.running_step, running_since: record.running_since } };
}

function toRun(token: string, record: RunRecord): ExploreRun {
  return {
    token,
    input: record.input,
    campaignId: record.campaign_id ?? "",
    product: record.product ?? null,
    competitors: record.competitors ?? null,
    campaigns: record.campaigns ?? null,
    leads: record.leads ?? null,
    proposals: record.proposals ?? null,
    linked: Boolean(record.claimed_by),
  };
}

const recordPath = (id: string) => `/api/collections/${COLLECTION}/records/${encodeURIComponent(id)}`;
const NO_LEASE = { running_step: "", running_since: "" };

/** Saves step outputs. `recordId` skips the lookup; `clearLease` releases the step lease in the same write. */
export async function updateRun(token: string, patch: Partial<Omit<ExploreRun, "token" | "input">>, options: { recordId?: string; clearLease?: boolean } = {}): Promise<void> {
  const id = options.recordId ?? (await findRecord(token))?.id;
  if (!id) throw new Error("Explore run not found.");
  const { campaignId, ...rest } = patch;
  const body: Record<string, unknown> = { ...rest, ...(options.clearLease ? NO_LEASE : {}) };
  if (campaignId !== undefined) body.campaign_id = campaignId;
  if (Object.keys(body).length === 0) return;
  await pocketBaseFetch(recordPath(id), { method: "PATCH", body: JSON.stringify(body) });
}

/** Marks `step` as running now (lease). Not atomic: two instances racing in the same instant may both take it. */
export async function takeLease(recordId: string, step: string): Promise<void> {
  await pocketBaseFetch(recordPath(recordId), { method: "PATCH", body: JSON.stringify({ running_step: step.slice(0, 20), running_since: new Date().toISOString() }) });
}

/** Releases the lease after a failure. Best effort: a stale lease expires on its own. */
export async function releaseLease(recordId: string): Promise<void> {
  await pocketBaseFetch(recordPath(recordId), { method: "PATCH", body: JSON.stringify(NO_LEASE) }).catch(() => {});
}

// PocketBase guarda fechas como "YYYY-MM-DD HH:MM:SS.sssZ"; la "T" del ISO rompe la comparación de strings.
const pbDate = (iso: string) => new Date(iso).toISOString().replace("T", " ");

async function countRuns(filter: string): Promise<number> {
  const list = await pocketBaseFetch<List<unknown>>(listPath({ filter, perPage: "1", fields: "id" }));
  return list.totalItems ?? 0;
}

export function countRunsByIp(ipHash: string, sinceIso: string): Promise<number> {
  return countRuns(`ip_hash = ${quote(ipHash)} && created >= ${quote(pbDate(sinceIso))}`);
}

/** Corridas ligadas a la cuenta (arrancadas con sesión o reclamadas) desde `sinceIso`. */
export function countRunsByOwner(userId: string, sinceIso: string): Promise<number> {
  return countRuns(`claimed_by = ${quote(userId)} && created >= ${quote(pbDate(sinceIso))}`);
}

const httpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
};

/** ExploreLead → campos de un registro de leads (mismo shape que business-search). */
function toLeadRecord(lead: ExploreLead, createdAt: string) {
  return {
    name: lead.name.slice(0, 255),
    maps_url: httpUrl(lead.maps_url),
    address: lead.address.slice(0, 1000),
    review_count: lead.review_count.slice(0, 30),
    average_rating: lead.average_rating.slice(0, 30),
    phone: (lead.phone || lead.whatsapp).slice(0, 100),
    email: lead.email.slice(0, 500),
    website: httpUrl(lead.website),
    category: lead.category.slice(0, 500),
    credit_cost: 0,
    // whatsapp en formato internacional (+dígitos): getLeadWhatsApp lo prefiere al teléfono al enviar.
    ...(lead.whatsapp ? { whatsapp: `+${lead.whatsapp.replace(/^\+/, "")}`.slice(0, 40), whatsapp_status: "verified" } : {}),
    created_at: createdAt,
  };
}

/** Lote de leads de la corrida. Devuelve el lote y el mapa id de /explorar → id creado en "leads". */
async function createRunBatch(record: RunRecord, leads: ExploreLead[], userId: string, businessId: string, claimedAt: string, onBatch: (id: string) => void) {
  const campaign = record.campaigns?.find((item) => item.id === record.campaign_id);
  const keywords = campaign?.keywords.length ? campaign.keywords : [campaign?.name || record.product?.name || "explorar"];
  const items = leads.slice(0, 150);
  const batch = await pocketBaseFetch<{ id: string }>("/api/collections/lead_batches/records", {
    method: "POST",
    body: JSON.stringify({
      keywords,
      country: (record.product?.country || record.product?.location || "-").slice(0, 100),
      user: userId,
      business: businessId,
      requested_count: items.length,
      result_count: 0,
      status: "running",
      created_at: claimedAt,
    }),
  });
  onBatch(batch.id);
  const { created, ids } = await createLeadRecords(batch.id, items.map((lead) => toLeadRecord(lead, claimedAt)));
  await pocketBaseFetch(`/api/collections/lead_batches/records/${encodeURIComponent(batch.id)}`, {
    method: "PATCH",
    body: JSON.stringify({ result_count: created, status: created === items.length ? "completed" : created > 0 ? "partial" : "failed" }),
  });
  const leadIds = new Map(items.flatMap((lead, index) => (ids[index] ? [[lead.id, ids[index]] as const] : [])));
  return { batchId: batch.id, leadIds };
}

/** Campañas (la elegida con el lote) y propuestas de la corrida. Best-effort: un fallo suelto se registra, nunca duplica. */
async function createRunWorkspace(record: RunRecord, leads: ExploreLead[], ids: { userId: string; businessId: string; batchId: string; leadIds: ReadonlyMap<string, string> }) {
  const campaigns = record.campaigns ?? [];
  const created = await Promise.allSettled(campaigns.map((campaign) =>
    createCampaign(campaignRecord(ids.userId, ids.businessId, campaign, campaign.id === record.campaign_id && ids.batchId ? [ids.batchId] : []))));
  const chosen = campaigns.findIndex((campaign) => campaign.id === record.campaign_id);
  const failedCampaigns = created.filter((result) => result.status === "rejected").length;
  const chosenResult = chosen >= 0 ? created[chosen] : undefined;
  let failedProposals = 0;
  if (chosenResult?.status === "fulfilled" && record.proposals?.length) {
    const leadNames = new Map(leads.map((lead) => [lead.id, lead.name]));
    const proposalIds = { userId: ids.userId, businessId: ids.businessId, campaignId: chosenResult.value };
    const results = await Promise.allSettled(record.proposals.map((proposal) => createProposal(proposalRecord(proposalIds, proposal, ids.leadIds, leadNames))));
    failedProposals = results.filter((result) => result.status === "rejected").length;
    const made = results.length - failedProposals;
    if (made > 0) logTeamActivity({ businessId: ids.businessId, actorId: ids.userId, userId: ids.userId, ownerUserId: ids.userId, role: "owner" }, "proposal_create", { targetType: "business", targetId: ids.businessId, meta: { count: made, source: "explore" } });
  }
  if (failedCampaigns || failedProposals) console.error("Explore claim: workspace incomplete", { failedCampaigns, failedProposals });
}

/** Texto editado por el visitante en el paso 5: id de lead de /explorar → cuerpo nuevo. */
export type ProposalEdits = ReadonlyMap<string, string>;

const EDIT_BODY_MAX = 1200;
const EDIT_LEAD_ID_MAX = 40;

/** {leadId: body} del cliente, acotado: como mucho EXPLORE_PROPOSAL_COUNT entradas, cuerpos no vacíos. */
export function parseProposalEdits(value: unknown): Map<string, string> {
  const edits = new Map<string, string>();
  if (!value || typeof value !== "object" || Array.isArray(value)) return edits;
  for (const [leadId, body] of Object.entries(value).slice(0, EXPLORE_PROPOSAL_COUNT)) {
    const text = typeof body === "string" ? body.trim() : "";
    if (leadId && leadId.length <= EDIT_LEAD_ID_MAX && text && text.length <= EDIT_BODY_MAX) edits.set(leadId, text);
  }
  return edits;
}

/** Ediciones hechas sobre el texto enmascarado que ve el visitante sin sesión: vuelven a los datos reales del negocio antes de guardarse. */
function restoreEdits(edits: ProposalEdits, leads: ExploreRun["leads"] | undefined): ProposalEdits {
  if (!edits.size || !leads?.length) return edits;
  const byId = new Map(leads.map((lead) => [lead.id, lead]));
  return new Map([...edits].map(([leadId, body]) => [leadId, restoreLeadText(body, byId.get(leadId))]));
}

/** Guarda las ediciones en una corrida todavía sin reclamar (así el reclamo por registro/Google las usa). False si ya se reclamó. */
export async function saveProposalEdits(token: string, edits: ProposalEdits): Promise<boolean> {
  const record = await findRecord(token);
  if (!record?.proposals || record.claimed_at) return false;
  if (edits.size) await pocketBaseFetch(recordPath(record.id), { method: "PATCH", body: JSON.stringify({ proposals: withEdits(record.proposals, restoreEdits(edits, record.leads)) }) });
  return true;
}

/**
 * claimed: el workspace se creó ahora. already: ya estaba en esta cuenta. pending: corrida sin terminar (queda ligada a la
 * cuenta; el workspace se crea al terminar). foreign: es de otra cuenta. missing: no existe.
 */
export type ClaimResult = "claimed" | "already" | "pending" | "foreign" | "missing" | "limit";

/** Cuerpos editados aplicados a las propuestas (solo las que cambian). */
function withEdits(proposals: ExploreRun["proposals"] | undefined, edits: ProposalEdits): NonNullable<ExploreRun["proposals"]> {
  return (proposals ?? []).map((proposal) => {
    const body = edits.get(proposal.leadId);
    return body && body !== proposal.body ? { ...proposal, body } : proposal;
  });
}

/** Corrida ya reclamada: pasa las ediciones a los borradores creados (solo status draft, emparejados por destinatario). */
async function editClaimedProposals(record: RunRecord, userId: string, edits: ProposalEdits) {
  const businessId = await findBusinessIdForRun(userId, record.id);
  if (!businessId) return;
  const byTo = new Map(withEdits(record.proposals, edits).filter((item) => edits.has(item.leadId)).map((item) => [item.to, item.body]));
  const drafts = (await listProposals(userId, { businessId })).filter((item) => item.status === "draft" && byTo.has(item.to));
  await Promise.all(drafts.map((item) => {
    const body = (byTo.get(item.to) ?? "").slice(0, bodyLimit(item.channel));
    return body && body !== item.body ? patchProposal(item.id, { body }) : null;
  }));
}

// Un reclamo por corrida a la vez en esta instancia (reclamo automático + "Enviar" + login casi juntos).
const claiming = new Map<string, Promise<ClaimResult>>();

/**
 * Pasa la corrida a la cuenta: negocio (ficha + competidores), lote de leads, todas las campañas (la elegida con el lote)
 * y las propuestas como borradores ligados a los leads creados. El workspace se crea una sola vez y solo con la corrida
 * terminada (paso 5 guardado); antes, la corrida queda ligada a la cuenta con su negocio y se completa al terminar.
 */
export function claimRun(token: string, userId: string, edits: ProposalEdits = new Map()): Promise<ClaimResult> {
  const previous = claiming.get(token);
  const next = (previous ?? Promise.resolve("missing" as ClaimResult)).catch(() => "missing" as ClaimResult).then(() => claimOnce(token, userId, edits));
  claiming.set(token, next);
  void next.catch(() => {}).finally(() => { if (claiming.get(token) === next) claiming.delete(token); });
  return next;
}

/**
 * Reclamo al entrar (registro, login, Google). Nunca lanza. True si la cookie de la corrida ya no hace falta
 * (reclamada, de otra cuenta o inexistente); false si hay que conservarla (sin terminar o falló: se reintenta después).
 */
export async function claimOnSignIn(token: string, userId: string, kind: "owner" | "member" = "owner"): Promise<boolean> {
  // Una cuenta member no crea negocios propios: la corrida no se le pasa (y su cookie ya no sirve).
  if (kind === "member") return true;
  const result = await claimRun(token, userId).catch((error) => {
    console.error("Leadta explore claim failed:", error instanceof Error ? error.message : "unknown error");
    return "error" as const;
  });
  return result !== "pending" && result !== "error";
}

async function claimOnce(token: string, userId: string, rawEdits: ProposalEdits): Promise<ClaimResult> {
  const record = await findRecord(token);
  if (!record) return "missing";
  const edits = restoreEdits(rawEdits, record.leads);
  const owner = record.claimed_by ?? "";
  if (owner && owner !== userId) return "foreign";
  if (record.claimed_at) {
    if (edits.size) await editClaimedProposals(record, userId, edits);
    return "already";
  }
  // Tope de negocios del plan: un reintento de esta misma corrida (negocio ya creado) no cuenta como uno nuevo.
  if (record.product && !(await findBusinessIdForRun(userId, record.id)) && !(await getBusinessQuota(userId)).canCreate) return "limit";
  const runPath = recordPath(record.id);
  const proposals = record.proposals ? withEdits(record.proposals, edits) : null;
  if (!record.product || !proposals) {
    // Sin terminar: queda ligada a la cuenta (el /explorar abierto la reclama al terminar) y, con ficha, el negocio ya existe.
    if (!owner) await pocketBaseFetch(runPath, { method: "PATCH", body: JSON.stringify({ claimed_by: userId }) });
    if (record.product) {
      const businessId = await createBusinessForRun(businessRecord(userId, record.id, record.product, record.competitors ?? null, record.campaigns ?? []));
      await ensureActiveBusiness(userId, businessId).catch(() => {});
    }
    return "pending";
  }

  // Marca y relee: si otra instancia marcó después, gana la última marca y esta llamada no crea nada.
  // ponytail: comparar-después-de-escribir, sin lock real; dos marcas casi simultáneas con relecturas cruzadas podrían duplicar. Índice único en lead_batches si pasa.
  const claimedAt = new Date().toISOString();
  await pocketBaseFetch(runPath, { method: "PATCH", body: JSON.stringify({ claimed_by: userId, claimed_at: claimedAt, ...(edits.size ? { proposals } : {}) }) });
  const markedAt = parseLeaseTime((await findRecord(token))?.claimed_at);
  if (Number.isFinite(markedAt) && markedAt !== Date.parse(claimedAt)) return "already";

  const leads = record.leads ?? [];
  let batchId = "";
  try {
    // Índice único en businesses.landing_run: un reintento reusa el negocio en vez de crear otro.
    const businessId = await createBusinessForRun(businessRecord(userId, record.id, record.product, record.competitors ?? null, record.campaigns ?? []));
    // Best effort: el negocio de la corrida queda activo aunque la cuenta ya tuviera otro; un fallo acá no corta el claim.
    await setActiveBusiness(userId, businessId).catch(() => {});
    const batch = leads.length ? await createRunBatch(record, leads, userId, businessId, claimedAt, (id) => { batchId = id; }) : null;
    await createRunWorkspace({ ...record, proposals }, leads, { userId, businessId, batchId, leadIds: batch?.leadIds ?? new Map() });
    return "claimed";
  } catch (error) {
    // Sin lote creado se libera la corrida para reintentar (el negocio se reusa); con lote creado queda reclamada (nunca dos lotes).
    if (!batchId) await pocketBaseFetch(runPath, { method: "PATCH", body: JSON.stringify({ claimed_by: userId, claimed_at: "" }) }).catch(() => {});
    throw error;
  }
}
