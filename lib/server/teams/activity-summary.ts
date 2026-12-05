// Parte pura de la consulta de actividad (sin red): filtros, resumen por miembro y CSV. El selfcheck la corre con node plano.

export const ACTIVITY_PAGE_SIZE = 50;
export const DEFAULT_RANGE_DAYS = 30;
export const MAX_RANGE_DAYS = 366;

const ID = /^[a-zA-Z0-9]{1,30}$/;
const ACTION = /^[a-z_]{1,60}$/;

export type ActivityFilters = { member: string; action: string; from: string; to: string; page: number };

/** Query string -> filtros válidos (fechas ISO, rango por defecto de 30 días, máximo 366); null si algún valor es inválido. */
export function parseActivityFilters(params: URLSearchParams, now: Date = new Date()): ActivityFilters | null {
  const member = params.get("member") ?? "";
  const action = params.get("action") ?? "";
  if (member && !ID.test(member)) return null;
  if (action && !ACTION.test(action)) return null;
  const toRaw = params.get("to");
  const fromRaw = params.get("from");
  const to = toRaw ? Date.parse(toRaw) : now.getTime();
  const from = fromRaw ? Date.parse(fromRaw) : to - DEFAULT_RANGE_DAYS * 86_400_000;
  if (!Number.isFinite(to) || !Number.isFinite(from) || from > to) return null;
  const pageRaw = params.get("page");
  const page = pageRaw === null ? 1 : Number(pageRaw);
  if (!Number.isInteger(page) || page < 1 || page > 10_000) return null;
  return { member, action, from: new Date(Math.max(from, to - MAX_RANGE_DAYS * 86_400_000)).toISOString(), to: new Date(to).toISOString(), page };
}

export type SummaryRow = { actor: string; action: string; credits: number; created: string; leads: number };
export type MemberSummary = { userId: string; credits: number; searches: number; leads: number; messages: number; lastActiveAt: string };

const SEARCH_ACTIONS = new Set(["lead_search", "people_search"]);
const MESSAGE_ACTIONS = new Set(["message_sent_whatsapp", "message_sent_email"]);

/** Resumen por actor: créditos netos (los reembolsos restan), búsquedas, leads entregados, mensajes enviados y última actividad. */
export function summarizeRows(rows: SummaryRow[], userIds: string[]): MemberSummary[] {
  const empty = (userId: string): MemberSummary => ({ userId, credits: 0, searches: 0, leads: 0, messages: 0, lastActiveAt: "" });
  const byUser = new Map<string, MemberSummary>(userIds.map((userId) => [userId, empty(userId)]));
  for (const row of rows) {
    let entry = byUser.get(row.actor);
    if (!entry) {
      entry = empty(row.actor);
      byUser.set(row.actor, entry);
    }
    const credits = Number.isFinite(row.credits) ? row.credits : 0;
    entry.credits += row.action === "credits_refund" ? -Math.abs(credits) : credits;
    if (SEARCH_ACTIONS.has(row.action)) {
      entry.searches += 1;
      entry.leads += Number.isFinite(row.leads) ? Math.max(0, row.leads) : 0;
    }
    if (MESSAGE_ACTIONS.has(row.action)) entry.messages += 1;
    if (row.created > entry.lastActiveAt) entry.lastActiveAt = row.created;
  }
  return [...byUser.values()];
}

/** Celda CSV: comillas dobles escapadas y apóstrofe inicial ante fórmulas (=, +, -, @). */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export const ACTIVITY_CSV_HEADER = ["created", "actor_name", "actor_email", "role", "action", "target_type", "target_id", "credits", "meta"] as const;

export type ActivityItem = {
  id: string;
  actor: { id: string; name: string; email: string; role: string };
  action: string;
  targetType: string;
  targetId: string;
  credits: number;
  meta: Record<string, unknown>;
  created: string;
};

/** Same columns and rows as the CSV (meta as JSON text), for the XLSX export. */
export function activityTable(items: ActivityItem[]): { columns: readonly string[]; rows: (string | number)[][] } {
  return {
    columns: ACTIVITY_CSV_HEADER,
    rows: items.map((item) => [item.created, item.actor.name, item.actor.email, item.actor.role, item.action, item.targetType, item.targetId, item.credits, JSON.stringify(item.meta)]),
  };
}

export function activityCsv(items: ActivityItem[]): string {
  const lines = items.map((item) => [item.created, item.actor.name, item.actor.email, item.actor.role, item.action, item.targetType, item.targetId, item.credits, item.meta].map(csvCell).join(","));
  return "﻿" + [ACTIVITY_CSV_HEADER.join(","), ...lines].join("\r\n") + "\r\n";
}
