import "server-only";
import { dueSlots, effectiveRule, firstContacts, followupBlockReason, followupCardRef, followupSlots, ID_PATTERN, pickFollowupChannel, type FollowupChannel, type FollowupRule, type FollowupSlot } from "@/lib/followups";
import { FOLLOWUP_MAX_DAYS, followupMaxSteps } from "@/lib/plans";
import { generateFollowup, type FollowupLead } from "@/lib/server/followup-generate";
import { followupHasPlan, isMissingSchema, readLeadFollowupState, ruleFromRow, type RuleRow } from "@/lib/server/followups";
import { isValidEmail } from "@/lib/server/google-gmail";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { listTemplates, TemplatesUnavailableError } from "@/lib/server/proposal-templates";
import { whatsAppMonthlyUsage } from "@/lib/server/scheduled-messages";
import { canSendVia } from "@/lib/server/teams/send-accounts";
import { getBusiness } from "@/lib/server/workspace/repository";
import { whatsAppDigits } from "@/lib/server/whatsapp";
import type { Business } from "@/lib/workspace/types";
import type { ProposalTemplate } from "@/lib/proposal-templates";

// Crea, just in time, las filas de seguimiento en scheduled_messages (kind "followup"): las envía dispatchDue como cualquier programado.
// Corre cada ~10 minutos (POST /api/scheduled/followups, llamado por el worker). Un paso se materializa cuando falta <= 30 min para su hora,
// con el texto escrito por la IA en ese momento. Idempotente: card_ref "fu:<lead>:<canal>:<paso>" + índice único (user, card_ref).

const SCHEDULED = "/api/collections/scheduled_messages/records";
const CONTACTS = "/api/collections/lead_contacts/records";
const DAY_MS = 86_400_000;
const RULES_PER_PAGE = 100;
const RULES_MAX_PAGES = 10;
const CONTACTS_PER_PAGE = 200;
const CONTACTS_MAX_PAGES = 5;
/** Filas nuevas por pasada: acota las llamadas de IA y el tiempo de la ruta. */
export const FOLLOWUPS_PER_RUN = 20;
const LEAD_CHUNK = 40;
const OLDER_MAX_PAGES = 10;

const quote = (value: string) => JSON.stringify(value);
const pbDate = (iso: string) => iso.replace("T", " ");

export type FollowupRunCounts = { rules: number; created: number; skipped: number; failed: number };

async function listEnabledRules(): Promise<RuleRow[]> {
  const rows: RuleRow[] = [];
  for (let page = 1; page <= RULES_MAX_PAGES; page++) {
    const result = await pocketBaseFetch<{ items: RuleRow[] }>(`/api/collections/followup_rules/records?${new URLSearchParams({ filter: "enabled = true", sort: "created", page: String(page), perPage: String(RULES_PER_PAGE), skipTotal: "1" })}`);
    rows.push(...result.items);
    if (result.items.length < RULES_PER_PAGE) break;
  }
  return rows;
}

type ContactRow = { lead?: string; contacted_at?: string; status?: string };

/** Contactos salientes del negocio en la ventana, más antiguos primero. */
async function recentContacts(row: RuleRow, since: string): Promise<{ leadId: string; contactedAt: string; status: string }[]> {
  const out: { leadId: string; contactedAt: string; status: string }[] = [];
  for (let page = 1; page <= CONTACTS_MAX_PAGES; page++) {
    const result = await pocketBaseFetch<{ items: ContactRow[] }>(`${CONTACTS}?${new URLSearchParams({ filter: `user = ${quote(row.user)} && business = ${quote(row.business)} && status = "contacted" && contacted_at >= ${quote(pbDate(since))}`, sort: "contacted_at", page: String(page), perPage: String(CONTACTS_PER_PAGE), skipTotal: "1", fields: "lead,contacted_at,status" })}`);
    for (const item of result.items) if (item.lead && item.contacted_at) out.push({ leadId: item.lead, contactedAt: new Date(item.contacted_at.replace(" ", "T")).toISOString(), status: item.status ?? "" });
    if (result.items.length < CONTACTS_PER_PAGE) break;
  }
  return out;
}

/** Leads con algún contacto saliente ANTERIOR a `since`: su primer contacto es más viejo que la ventana (no son candidatos). */
async function leadsContactedBefore(row: RuleRow, leadIds: string[], since: string): Promise<Set<string>> {
  const older = new Set<string>();
  for (let i = 0; i < leadIds.length; i += LEAD_CHUNK) {
    const part = leadIds.slice(i, i + LEAD_CHUNK);
    const filter = `user = ${quote(row.user)} && status = "contacted" && contacted_at < ${quote(pbDate(since))} && (${part.map((id) => `lead = ${quote(id)}`).join(" || ")})`;
    // Un lead puede tener varios contactos viejos: se pagina hasta una página corta (con perPage = tamaño del lote se podían perder leads y enviarles seguimiento).
    for (let page = 1; page <= OLDER_MAX_PAGES; page++) {
      const result = await pocketBaseFetch<{ items: ContactRow[] }>(`${CONTACTS}?${new URLSearchParams({ filter, sort: "contacted_at", page: String(page), perPage: String(CONTACTS_PER_PAGE), skipTotal: "1", fields: "lead" })}`);
      for (const item of result.items) if (item.lead) older.add(item.lead);
      if (result.items.length < CONTACTS_PER_PAGE) break;
    }
  }
  return older;
}

async function followupExists(userId: string, leadId: string, step: number): Promise<boolean> {
  const filter = `user = ${quote(userId)} && (card_ref = ${quote(followupCardRef(leadId, "whatsapp", step))} || card_ref = ${quote(followupCardRef(leadId, "email", step))})`;
  return (await pocketBaseFetch<{ items: { id: string }[] }>(`${SCHEDULED}?${new URLSearchParams({ filter, perPage: "1", skipTotal: "1", fields: "id" })}`)).items.length > 0;
}

type LeadRow = { name?: string; category?: string; address?: string; city?: string; website?: string; phone?: string; whatsapp?: string; email?: string; source_context?: Record<string, unknown> | null };

async function readLead(userId: string, leadId: string): Promise<(FollowupLead & { whatsapp: string; email: string }) | null> {
  const params = new URLSearchParams({ filter: `id = ${quote(leadId)} && batch.user = ${quote(userId)}`, perPage: "1", skipTotal: "1", fields: "name,category,address,city,website,phone,whatsapp,email,source_context" });
  const row = (await pocketBaseFetch<{ items: LeadRow[] }>(`/api/collections/leads/records?${params}`)).items[0];
  if (!row) return null;
  const context = row.source_context ?? {};
  const description = typeof context.description === "string" ? context.description : typeof context.owner_description === "string" ? context.owner_description : "";
  return { name: row.name ?? "", category: row.category ?? "", city: row.city ?? "", website: row.website ?? "", description, whatsapp: whatsAppDigits(row.whatsapp ?? "") || whatsAppDigits(row.phone ?? ""), email: row.email ?? "" };
}

async function lastSentMessage(userId: string, leadId: string): Promise<string> {
  const result = await pocketBaseFetch<{ items: { message?: string }[] }>(`${CONTACTS}?${new URLSearchParams({ filter: `user = ${quote(userId)} && lead = ${quote(leadId)} && status = "contacted"`, sort: "-contacted_at", perPage: "1", skipTotal: "1", fields: "message" })}`);
  return result.items[0]?.message ?? "";
}

/** Plantilla de seguimiento del canal: la elegida en la regla o, si no, la más reciente. */
function pickTemplate(templates: readonly ProposalTemplate[], rule: FollowupRule, channel: FollowupChannel): ProposalTemplate | null {
  const wanted = channel === "whatsapp" ? rule.templateWhatsapp : rule.templateGmail;
  const kind = channel === "whatsapp" ? "whatsapp" : "gmail";
  const ofChannel = templates.filter((template) => template.channel === kind);
  return ofChannel.find((template) => template.id === wanted) ?? [...ofChannel].sort((a, b) => b.updated.localeCompare(a.updated))[0] ?? null;
}

type Budget = { left: number };

/** WhatsApp si el negocio lo tiene conectado, el lead tiene número y queda cupo mensual; si no, correo. Nunca los dos. */
async function chooseChannel(userId: string, businessId: string, lead: { whatsapp: string; email: string }): Promise<FollowupChannel | null> {
  const ctx = { ownerId: userId, businessId };
  const wa = lead.whatsapp
    ? (await canSendVia("whatsapp", ctx).catch(() => false)) && (await whatsAppMonthlyUsage(userId, businessId).catch(() => ({ remaining: 0 }))).remaining > 0
    : false;
  const mail = !wa && lead.email && isValidEmail(lead.email) ? await canSendVia("email", ctx).catch(() => false) : false;
  return pickFollowupChannel({ whatsapp: wa, email: mail });
}

async function materialize(row: RuleRow, rule: FollowupRule, business: Business, templates: ProposalTemplate[], leadId: string, firstContactAt: string, slot: FollowupSlot, total: number, now: number): Promise<"created" | "skipped" | "failed"> {
  if (await followupExists(row.user, leadId, slot.step)) return "skipped";
  const state = await readLeadFollowupState(row.user, leadId);
  if (!state) return "skipped";
  // Mismo chequeo que antes de enviar: no se crea un seguimiento que ya nacería frenado.
  if (followupBlockReason({ ruleEnabled: true, step: slot.step, maxSteps: total, contactStatus: state.contactStatus, archived: state.archived, hasReply: state.hasReply, firstContactAt, sendAt: slot.at })) return "skipped";
  const lead = await readLead(row.user, leadId);
  if (!lead) return "skipped";
  const channel = await chooseChannel(row.user, row.business, lead);
  if (!channel) return "skipped";
  const draft = await generateFollowup({ business, lead, channel, step: slot.step, total: rule.steps.length, template: pickTemplate(templates, rule, channel), previousMessage: await lastSentMessage(row.user, leadId) });
  if (!draft) return "failed";
  const sendAt = new Date(Math.max(slot.at, now)).toISOString();
  try {
    const created = await pocketBaseFetch<Record<string, unknown>>(SCHEDULED, {
      method: "POST",
      body: JSON.stringify({ user: row.user, business: row.business, channel, lead_id: leadId, lead_name: lead.name.slice(0, 300), recipient: channel === "email" ? lead.email : lead.whatsapp, subject: draft.subject, body: draft.body, send_at: pbDate(sendAt), status: "scheduled", card_ref: followupCardRef(leadId, channel, slot.step), kind: "followup", followup_step: slot.step }),
    });
    // Sin el campo `kind` PocketBase lo ignora y la fila saldría como un programado manual: se cancela y se avisa.
    if (!("kind" in created)) {
      await pocketBaseFetch(`${SCHEDULED}/${encodeURIComponent(String(created.id))}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled", error: "schema" }) }).catch(() => undefined);
      throw new Error("scheduled_messages.kind is missing: apply pb_migrations/1798400000_add_followups.js");
    }
    return "created";
  } catch (error) {
    // Índice único (user, card_ref): otra pasada ya la creó.
    if (await followupExists(row.user, leadId, slot.step).catch(() => false)) return "skipped";
    throw error;
  }
}

async function processRule(row: RuleRow, hasPlan: boolean, budget: Budget, counts: FollowupRunCounts, deadline: number, now: number) {
  const rule = effectiveRule(ruleFromRow(row, hasPlan), hasPlan);
  const enabledAt = Date.parse(rule.enabledAt);
  if (!rule.enabled || !Number.isFinite(enabledAt)) return;
  const since = new Date(Math.max(enabledAt, now - FOLLOWUP_MAX_DAYS * DAY_MS)).toISOString();
  const contacts = await recentContacts(row, since);
  if (!contacts.length) return;
  const leadIds = [...new Set(contacts.map((contact) => contact.leadId))];
  const older = await leadsContactedBefore(row, leadIds, since);
  const firsts = firstContacts(contacts.filter((contact) => !older.has(contact.leadId)), rule.enabledAt);
  const pending: { leadId: string; first: string; slot: FollowupSlot }[] = [];
  for (const [leadId, first] of firsts) {
    for (const slot of dueSlots(followupSlots(first, rule.steps, rule.sendHour, rule.timezone), now)) pending.push({ leadId, first, slot });
  }
  if (!pending.length) return;
  const business = await getBusiness(row.user, row.business);
  if (!business) return;
  const templates = await listTemplates(row.user, row.business, undefined, "followup").catch((error) => { if (error instanceof TemplatesUnavailableError) return []; throw error; });
  pending.sort((a, b) => a.slot.at - b.slot.at);
  for (const item of pending) {
    if (budget.left <= 0 || Date.now() > deadline) return;
    try {
      const outcome = await materialize(row, rule, business, templates, item.leadId, item.first, item.slot, followupMaxSteps(hasPlan), now);
      if (outcome === "created") { budget.left--; counts.created++; } else if (outcome === "failed") counts.failed++; else counts.skipped++;
    } catch (error) {
      counts.failed++;
      console.error("Follow-up not created", error instanceof Error ? error.message.slice(0, 160) : "unknown");
    }
  }
}

/** Una pasada del job. Sin la migración (colección inexistente) no hace nada. */
export async function createDueFollowups(deadline: number, now = Date.now()): Promise<FollowupRunCounts> {
  const counts: FollowupRunCounts = { rules: 0, created: 0, skipped: 0, failed: 0 };
  let rows: RuleRow[];
  try {
    rows = await listEnabledRules();
  } catch (error) {
    if (isMissingSchema(error)) return counts;
    throw error;
  }
  const budget: Budget = { left: FOLLOWUPS_PER_RUN };
  const plans = new Map<string, boolean>();
  for (const row of rows) {
    if (budget.left <= 0 || Date.now() > deadline) break;
    if (!ID_PATTERN.test(row.user) || !ID_PATTERN.test(row.business)) continue;
    counts.rules++;
    try {
      if (!plans.has(row.user)) plans.set(row.user, await followupHasPlan(row.user));
      await processRule(row, plans.get(row.user) as boolean, budget, counts, deadline, now);
    } catch (error) {
      counts.failed++;
      console.error("Follow-up rule failed", error instanceof Error ? error.message.slice(0, 160) : "unknown");
    }
  }
  return counts;
}
