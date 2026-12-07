import "server-only";
import { defaultFollowupRule, effectiveRule, followupBlockReason, ID_PATTERN, type FollowupBlockReason, type FollowupRule, type FollowupRuleInput, type FollowupState } from "@/lib/followups";
import { FOLLOWUP_MAX_DAYS, followupMaxSteps } from "@/lib/plans";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { listTemplates, TemplatesUnavailableError } from "@/lib/server/proposal-templates";
import { getPlanLimits } from "@/lib/server/usage-limits";

// Seguimiento automático: reglas por negocio (colección followup_rules, migración 1798400000) y la guarda que se chequea justo antes
// de enviar cada seguimiento. Solo el servidor (superuser) lee y escribe; cada consulta filtra por user + business.
// Sin la migración todo degrada sin romper: el estado devuelve `available: false` y el job no hace nada.

const RULES = "/api/collections/followup_rules/records";
const quote = (value: string) => JSON.stringify(value);
const pbDate = (iso: string) => iso.replace("T", " ");
const isoOf = (value: unknown) => (typeof value === "string" && value ? new Date(value.replace(" ", "T")).toISOString() : "");

export class FollowupsUnavailableError extends Error {
  constructor() {
    super("followups unavailable");
    this.name = "FollowupsUnavailableError";
  }
}

export type RuleRow = { id: string; user: string; business: string; enabled?: boolean; enabled_at?: string; steps?: unknown; send_hour?: number; timezone?: string; template_whatsapp?: string; template_gmail?: string };

/** Colección inexistente (404) o esquema sin migrar (400): el seguimiento no está disponible todavía. */
export const isMissingSchema = (error: unknown) => error instanceof PocketBaseRequestError && (error.status === 404 || error.status === 400);

/** Dueños (role owner) cuentan como plan pago; el resto según su suscripción activa. */
export async function followupHasPlan(userId: string): Promise<boolean> {
  const [user, limits] = await Promise.all([pocketBaseFetch<{ role?: string }>(`/api/collections/users/records/${encodeURIComponent(userId)}?fields=role`), getPlanLimits(userId)]);
  return user.role === "owner" || limits.hasPlan;
}

const intList = (value: unknown): number[] => {
  const source = typeof value === "string" ? (() => { try { return JSON.parse(value); } catch { return null; } })() : value;
  return Array.isArray(source) ? source.filter((item): item is number => typeof item === "number" && Number.isInteger(item) && item >= 1 && item <= FOLLOWUP_MAX_DAYS) : [];
};

/** Regla guardada tal cual (sin aplicar el plan); `hasPlan` solo elige los valores por defecto de una fila sin pasos. */
export function ruleFromRow(row: RuleRow | null, hasPlan: boolean): FollowupRule {
  const fallback = defaultFollowupRule(hasPlan);
  if (!row) return fallback;
  const steps = [...new Set(intList(row.steps))].sort((a, b) => a - b);
  return {
    enabled: row.enabled === true,
    enabledAt: isoOf(row.enabled_at),
    steps: steps.length ? steps : fallback.steps,
    sendHour: typeof row.send_hour === "number" && row.send_hour >= 0 && row.send_hour <= 23 ? row.send_hour : fallback.sendHour,
    timezone: row.timezone || fallback.timezone,
    templateWhatsapp: ID_PATTERN.test(row.template_whatsapp ?? "") ? (row.template_whatsapp as string) : "",
    templateGmail: ID_PATTERN.test(row.template_gmail ?? "") ? (row.template_gmail as string) : "",
  };
}

async function findRuleRow(userId: string, businessId: string): Promise<RuleRow | null> {
  const params = new URLSearchParams({ filter: `user = ${quote(userId)} && business = ${quote(businessId)}`, perPage: "1", skipTotal: "1" });
  try {
    return (await pocketBaseFetch<{ items: RuleRow[] }>(`${RULES}?${params}`)).items[0] ?? null;
  } catch (error) {
    if (isMissingSchema(error)) throw new FollowupsUnavailableError();
    throw error;
  }
}

async function followupTemplates(userId: string, businessId: string): Promise<FollowupState["templates"]> {
  try {
    return (await listTemplates(userId, businessId, undefined, "followup")).map((template) => ({ id: template.id, name: template.name, channel: template.channel }));
  } catch (error) {
    if (error instanceof TemplatesUnavailableError) return [];
    throw error;
  }
}

async function stateOf(userId: string, businessId: string, hasPlan: boolean, row: RuleRow | null): Promise<FollowupState> {
  return {
    available: true,
    hasPlan,
    limits: { maxDays: FOLLOWUP_MAX_DAYS, maxSteps: followupMaxSteps(hasPlan), configurable: hasPlan },
    // Lo que rige HOY con el plan actual (al bajar de plan se ve el tope real).
    rule: effectiveRule(ruleFromRow(row, hasPlan), hasPlan),
    templates: await followupTemplates(userId, businessId),
  };
}

/** Estado para la UI. `userId` = dueño del negocio. */
export async function readFollowupState(userId: string, businessId: string): Promise<FollowupState> {
  const hasPlan = await followupHasPlan(userId);
  try {
    return await stateOf(userId, businessId, hasPlan, await findRuleRow(userId, businessId));
  } catch (error) {
    if (error instanceof FollowupsUnavailableError) return { available: false, hasPlan, limits: { maxDays: FOLLOWUP_MAX_DAYS, maxSteps: followupMaxSteps(hasPlan), configurable: hasPlan }, rule: defaultFollowupRule(hasPlan), templates: [] };
    throw error;
  }
}

/** Una plantilla guardada en la regla debe ser de seguimiento, del negocio y del canal (si no, se rechaza). */
async function templateOk(userId: string, businessId: string, id: string, channel: "gmail" | "whatsapp"): Promise<boolean> {
  if (!id) return true;
  return (await followupTemplates(userId, businessId)).some((template) => template.id === id && template.channel === channel);
}

export class FollowupInputError extends Error {
  constructor() {
    super("invalid followup input");
    this.name = "FollowupInputError";
  }
}

/** Guarda la regla del negocio. Activar (de apagada a encendida) fija `enabled_at`: solo cuentan leads contactados desde ese momento. */
export async function saveFollowupRule(userId: string, businessId: string, input: FollowupRuleInput, now = Date.now()): Promise<FollowupState> {
  const hasPlan = await followupHasPlan(userId);
  if (!(await templateOk(userId, businessId, input.templateWhatsapp ?? "", "whatsapp")) || !(await templateOk(userId, businessId, input.templateGmail ?? "", "gmail"))) throw new FollowupInputError();
  const row = await findRuleRow(userId, businessId);
  const current = ruleFromRow(row, hasPlan);
  const next = { ...current, ...input };
  const body: Record<string, unknown> = {
    enabled: next.enabled,
    steps: hasPlan ? next.steps : [1],
    send_hour: next.sendHour,
    timezone: next.timezone,
    template_whatsapp: next.templateWhatsapp,
    template_gmail: next.templateGmail,
  };
  if (next.enabled && (!current.enabled || !current.enabledAt)) body.enabled_at = pbDate(new Date(now).toISOString());
  let saved: RuleRow;
  try {
    if (row) saved = await pocketBaseFetch<RuleRow>(`${RULES}/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify(body) });
    else saved = await pocketBaseFetch<RuleRow>(RULES, { method: "POST", body: JSON.stringify({ user: userId, business: businessId, ...body }) });
  } catch (error) {
    if (isMissingSchema(error)) throw new FollowupsUnavailableError();
    throw error;
  }
  return stateOf(userId, businessId, hasPlan, saved);
}

// ---------- Guarda previa al envío ----------

export type LeadFollowupState = { contactStatus: string; archived: boolean; hasReply: boolean; firstContactAt: string };

/** Estado del lead para decidir un seguimiento (solo si es del usuario); null si no existe. Una consulta por dato, sin N+1 sobre listas. */
export async function readLeadFollowupState(userId: string, leadId: string): Promise<LeadFollowupState | null> {
  if (!ID_PATTERN.test(leadId)) return null;
  const leadParams = new URLSearchParams({ filter: `id = ${quote(leadId)} && batch.user = ${quote(userId)}`, perPage: "1", skipTotal: "1", fields: "id,contact_status,archived_at" });
  const lead = (await pocketBaseFetch<{ items: { contact_status?: string; archived_at?: string }[] }>(`/api/collections/leads/records?${leadParams}`)).items[0];
  if (!lead) return null;
  const contactParams = (status: string, sort: string) => new URLSearchParams({ filter: `user = ${quote(userId)} && lead = ${quote(leadId)} && status = ${quote(status)}`, sort, perPage: "1", skipTotal: "1", fields: "contacted_at" });
  const [first, reply] = await Promise.all([
    pocketBaseFetch<{ items: { contacted_at?: string }[] }>(`/api/collections/lead_contacts/records?${contactParams("contacted", "contacted_at")}`),
    pocketBaseFetch<{ items: { contacted_at?: string }[] }>(`/api/collections/lead_contacts/records?${contactParams("replied", "-contacted_at")}`),
  ]);
  return { contactStatus: lead.contact_status ?? "", archived: Boolean(lead.archived_at), hasReply: reply.items.length > 0, firstContactAt: isoOf(first.items[0]?.contacted_at) };
}

/**
 * Chequeo justo antes de enviar un seguimiento: regla encendida, paso dentro del tope del plan de HOY, lead sin responder ni cerrado ni archivado
 * y dentro de los 7 días del primer contacto. Devuelve el motivo para cancelar o null si puede salir.
 */
export async function followupBlock(row: { user: string; business?: string; lead_id: string; send_at: string; followup_step?: number }): Promise<FollowupBlockReason | null> {
  const businessId = typeof row.business === "string" ? row.business : "";
  const [hasPlan, rule, lead] = await Promise.all([
    followupHasPlan(row.user),
    businessId ? findRuleRow(row.user, businessId).catch((error) => { if (error instanceof FollowupsUnavailableError) return null; throw error; }) : Promise.resolve(null),
    readLeadFollowupState(row.user, row.lead_id),
  ]);
  if (!lead) return "archived";
  return followupBlockReason({
    ruleEnabled: rule?.enabled === true,
    step: row.followup_step ?? 1,
    maxSteps: followupMaxSteps(hasPlan),
    contactStatus: lead.contactStatus,
    archived: lead.archived,
    hasReply: lead.hasReply,
    firstContactAt: lead.firstContactAt,
    // La hora programada (no la de despacho): un retraso de minutos del dispatcher no puede pasar un paso del límite de 7 días.
    sendAt: Date.parse(row.send_at.replace(" ", "T")),
  });
}
