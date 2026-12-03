import { filterString, listRecords, pocketBaseDate } from "@/app/api/owner/_shared";
import { PocketBaseRequestError } from "@/lib/server/pocketbase";
import { TEAM_ACTIONS, monthStartIso } from "@/lib/teams";

// Owner "Equipos y vendedores": lectura (superuser) de business_members, team_invites, credit_spend, team_activity y lead_batches.
// Cada fuente se lee con UN barrido paginado de campos mínimos (nada de N+1) y se agrega en memoria. Si una colección o un campo
// todavía no existe en el PocketBase (migración sin aplicar: 404/400) la fuente se informa en `unavailable` y aporta vacío.

export const TEAM_RANGES = [7, 30, 90] as const;
export type TeamRange = (typeof TEAM_RANGES)[number];
export const isTeamRange = (value: number): value is TeamRange => (TEAM_RANGES as readonly number[]).includes(value);

const DAY = 86_400_000;
const INACTIVE_DAYS = 14;
const CAP_ALERT = 0.8;
const INVITE_WINDOW_DAYS = 90;
const SCAN_PAGE = 500;
/** ponytail: tope por fuente (páginas de 500). Si se alcanza, la respuesta marca `truncated`; habría que pasar a vistas/cursores. */
const SCAN_MAX_PAGES = 40;
const MEMBERS_MAX_PAGES = 20;
const INVITES_MAX_PAGES = 10;
const RANKING_MAX = 200;
const ALERT_LIST_MAX = 50;
export const ACTIVITY_PER_PAGE = 25;
export const ACTIVITY_MAX_PAGE = 1000;
export const EXPORT_MAX_ROWS = 5000;

const WORK_ACTIONS_STATUS = "lead_status_change";
const SEARCH_ACTIONS = new Set(["lead_search", "people_search"]);

type Unavailable = "business_members" | "team_invites" | "credit_spend" | "team_activity" | "lead_batches" | "users";

const time = (value: unknown) => (typeof value === "string" && value ? Date.parse(value.replace(" ", "T")) || 0 : 0);
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const str = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : "");
const iso = (value: number) => (value ? new Date(value).toISOString() : "");
const round = (value: number) => Math.round(value * 100) / 100;

/** Una fuente que no existe todavía (404) o cuyo campo no existe (400) cuenta como vacía; cualquier otro error se propaga. */
function missing(error: unknown) {
  return error instanceof PocketBaseRequestError && (error.status === 404 || error.status === 400);
}

type Scan<T> = { items: T[]; truncated: boolean; unavailable: boolean };

async function scan<T>(collection: string, params: Record<string, string>, maxPages: number): Promise<Scan<T>> {
  const items: T[] = [];
  try {
    for (let page = 1; page <= maxPages; page++) {
      const result = await listRecords<T>(collection, { ...params, perPage: SCAN_PAGE, page, skipTotal: 1 });
      items.push(...result.items);
      if (result.items.length < SCAN_PAGE) return { items, truncated: false, unavailable: false };
    }
    return { items, truncated: true, unavailable: false };
  } catch (error) {
    if (missing(error)) return { items: [], truncated: false, unavailable: true };
    throw error;
  }
}

// ---------- tipos de respuesta ----------

export type TeamSellerRow = {
  userId: string;
  name: string;
  email: string;
  businessId: string;
  businessName: string;
  role: "admin" | "seller";
  credits: number;
  searches: number;
  leads: number;
  whatsapp: number;
  emails: number;
  statusChanges: number;
  actions: number;
  lastActivity: string;
  monthlyCap: number;
  spentMonth: number;
};

export type TeamBusinessRow = {
  businessId: string;
  name: string;
  ownerEmail: string;
  ownerName: string;
  admins: number;
  sellers: number;
  actions: number;
  memberCredits: number;
  ownerCredits: number;
  lastActivity: string;
};

export type TeamAlerts = {
  capReached: { userId: string; name: string; email: string; businessId: string; businessName: string; cap: number; spent: number; percent: number }[];
  expiredInvites: { id: string; businessId: string; businessName: string; role: string; kind: string; email: string; expiresAt: string }[];
  expiredInvitesTotal: number;
  inactiveSellers: { userId: string; name: string; email: string; businessId: string; businessName: string; lastActivity: string }[];
};

export type TeamsOverview = {
  range: TeamRange;
  generatedAt: string;
  truncated: boolean;
  unavailable: Unavailable[];
  kpis: {
    teamBusinesses: number;
    admins: number;
    sellers: number;
    memberAccounts: number;
    activeSellers: number;
    invitesCreated: number;
    invitesAccepted: number;
    invitesExpired: number;
    acceptanceRate: number | null;
    creditsMembers: number;
    creditsOwners: number;
    messagesWhatsapp: number;
    messagesEmail: number;
  };
  sellers: TeamSellerRow[];
  businesses: TeamBusinessRow[];
  alerts: TeamAlerts;
};

// ---------- lectura ----------

type MemberRecord = {
  id: string;
  business: string;
  user: string;
  role: string;
  monthly_cap?: number;
  created: string;
  expand?: {
    user?: { id: string; email?: string; name?: string };
    business?: { id: string; name?: string; user?: string; active?: boolean };
  };
};
type ActivityRecord = { business: string; actor: string; role?: string; action: string; created: string };
type SpendRecord = { business: string; user: string; amount?: number; created: string };
type InviteRecord = {
  id: string; business: string; role: string; kind: string; email?: string; expires_at?: string; revoked?: boolean; uses?: number; accepted_at?: string; created: string;
  expand?: { business?: { id: string; name?: string } };
};
type BatchRecord = { created_by?: string; business?: string; result_count?: number };
type OwnerUser = { id: string; email?: string; name?: string };

const memberKey = (business: string, user: string) => `${business}:${user}`;

/** Dueños de los negocios con equipo: una consulta por cada 40 ids (sin N+1). */
async function loadOwners(ids: string[]): Promise<Map<string, OwnerUser>> {
  const owners = new Map<string, OwnerUser>();
  for (let start = 0; start < ids.length; start += 40) {
    const chunk = ids.slice(start, start + 40);
    const result = await listRecords<OwnerUser>("users", { perPage: chunk.length, skipTotal: 1, fields: "id,email,name", filter: chunk.map((id) => `id = ${filterString(id)}`).join(" || ") });
    for (const user of result.items) owners.set(user.id, user);
  }
  return owners;
}

async function countMemberAccounts(): Promise<number | null> {
  try {
    return (await listRecords("users", { perPage: 1, fields: "id", filter: `kind = "member"` })).totalItems;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export async function loadTeamsOverview(range: TeamRange, now = Date.now()): Promise<TeamsOverview> {
  const rangeStart = now - range * DAY;
  const scanStart = now - Math.max(range, INACTIVE_DAYS) * DAY;
  const monthStart = time(monthStartIso(new Date(now)));
  const spendStart = Math.min(rangeStart, monthStart);
  const inviteStart = now - INVITE_WINDOW_DAYS * DAY;
  const db = (ms: number) => filterString(pocketBaseDate(new Date(ms)));

  const [membersScan, activityScan, spendScan, invitesScan, batchesScan, memberAccounts] = await Promise.all([
    scan<MemberRecord>("business_members", {
      filter: "active = true", sort: "created", expand: "user,business",
      fields: "id,business,user,role,monthly_cap,created,expand.user.id,expand.user.email,expand.user.name,expand.business.id,expand.business.name,expand.business.user,expand.business.active",
    }, MEMBERS_MAX_PAGES),
    scan<ActivityRecord>("team_activity", {
      filter: `(role = "admin" || role = "seller") && created >= ${db(scanStart)}`, sort: "-created", fields: "business,actor,role,action,created",
    }, SCAN_MAX_PAGES),
    scan<SpendRecord>("credit_spend", { filter: `created >= ${db(spendStart)}`, sort: "-created", fields: "business,user,amount,created" }, SCAN_MAX_PAGES),
    scan<InviteRecord>("team_invites", {
      filter: `created >= ${db(inviteStart)}`, sort: "-created", expand: "business",
      fields: "id,business,role,kind,email,expires_at,revoked,uses,accepted_at,created,expand.business.id,expand.business.name",
    }, INVITES_MAX_PAGES),
    scan<BatchRecord>("lead_batches", { filter: `created_by != "" && created_at >= ${db(rangeStart)}`, fields: "created_by,business,result_count" }, SCAN_MAX_PAGES),
    countMemberAccounts(),
  ]);

  // Miembros no dueños de negocios vivos; ownerRows cuenta las filas "owner" (informativo).
  const businessInfo = new Map<string, { name: string; ownerId: string }>();
  const members = new Map<string, MemberRecord>();
  for (const row of membersScan.items) {
    const business = row.expand?.business;
    if (!business || business.active === false || !business.user) continue;
    businessInfo.set(business.id, { name: str(business.name), ownerId: business.user });
    if ((row.role === "admin" || row.role === "seller") && row.user !== business.user) members.set(memberKey(row.business, row.user), row);
  }
  const teamBusinessIds = [...new Set([...members.values()].map((row) => row.business))];
  const owners = await loadOwners([...new Set(teamBusinessIds.map((id) => businessInfo.get(id)?.ownerId ?? "").filter(Boolean))]);

  // Estadísticas por miembro y por negocio.
  const stats = new Map<string, TeamSellerRow & { lastMs: number }>();
  for (const [key, row] of members) {
    const user = row.expand?.user;
    stats.set(key, {
      userId: row.user, name: str(user?.name), email: str(user?.email), businessId: row.business, businessName: businessInfo.get(row.business)?.name ?? "",
      role: row.role as "admin" | "seller", credits: 0, searches: 0, leads: 0, whatsapp: 0, emails: 0, statusChanges: 0, actions: 0, lastActivity: "",
      monthlyCap: Math.max(0, Math.floor(num(row.monthly_cap))), spentMonth: 0, lastMs: 0,
    });
  }
  const businessStats = new Map<string, TeamBusinessRow & { lastMs: number }>();
  for (const id of teamBusinessIds) {
    const info = businessInfo.get(id)!;
    const owner = owners.get(info.ownerId);
    businessStats.set(id, { businessId: id, name: info.name, ownerEmail: str(owner?.email), ownerName: str(owner?.name), admins: 0, sellers: 0, actions: 0, memberCredits: 0, ownerCredits: 0, lastActivity: "", lastMs: 0 });
  }
  for (const row of members.values()) {
    const entry = businessStats.get(row.business);
    if (entry) entry[row.role === "admin" ? "admins" : "sellers"]++;
  }

  for (const row of activityScan.items) {
    const at = time(row.created);
    const member = stats.get(memberKey(row.business, row.actor));
    const team = businessStats.get(row.business);
    if (member && at > member.lastMs) member.lastMs = at;
    if (team && at > team.lastMs) team.lastMs = at;
    if (at < rangeStart) continue;
    if (team) team.actions++;
    if (!member) continue;
    member.actions++;
    if (SEARCH_ACTIONS.has(row.action)) member.searches++;
    else if (row.action === "message_sent_whatsapp") member.whatsapp++;
    else if (row.action === "message_sent_email") member.emails++;
    else if (row.action === WORK_ACTIONS_STATUS) member.statusChanges++;
  }

  let creditsMembers = 0;
  let creditsOwners = 0;
  for (const row of spendScan.items) {
    const at = time(row.created);
    const amount = num(row.amount);
    const info = businessInfo.get(row.business);
    if (!info) continue;
    const member = stats.get(memberKey(row.business, row.user));
    const team = businessStats.get(row.business);
    const fromOwner = row.user === info.ownerId;
    if (at >= monthStart && member) member.spentMonth += amount;
    if (at < rangeStart) continue;
    if (fromOwner) creditsOwners += amount;
    else creditsMembers += amount;
    if (team) team[fromOwner ? "ownerCredits" : "memberCredits"] += amount;
    if (member) member.credits += amount;
  }

  for (const row of batchesScan.items) {
    const member = stats.get(memberKey(str(row.business, 30), str(row.created_by, 30)));
    if (member) member.leads += num(row.result_count);
  }

  // Invitaciones: KPIs del rango; las vencidas sin usar de los últimos 90 días alimentan las alertas.
  const acceptedInvite = (row: InviteRecord) => Boolean(row.accepted_at) || num(row.uses) > 0;
  const expiredInvite = (row: InviteRecord) => !acceptedInvite(row) && !row.revoked && time(row.expires_at) > 0 && time(row.expires_at) < now;
  const invitesInRange = invitesScan.items.filter((row) => time(row.created) >= rangeStart);
  const invitesCreated = invitesInRange.length;
  const invitesAccepted = invitesInRange.filter(acceptedInvite).length;
  const expiredAll = invitesScan.items.filter(expiredInvite);

  const sellers = [...stats.values()].map((entry) => {
    const { lastMs, ...row } = entry;
    return { ...row, credits: round(row.credits), spentMonth: round(row.spentMonth), lastActivity: iso(lastMs) };
  });
  const ranking = [...sellers].sort((a, b) => b.credits - a.credits || b.actions - a.actions || a.email.localeCompare(b.email)).slice(0, RANKING_MAX);
  const businesses = [...businessStats.values()]
    .map((entry) => { const { lastMs, ...row } = entry; return { ...row, memberCredits: round(row.memberCredits), ownerCredits: round(row.ownerCredits), lastActivity: iso(lastMs) }; })
    .sort((a, b) => b.actions - a.actions || b.memberCredits - a.memberCredits || a.name.localeCompare(b.name));

  const sellerStats = sellers.filter((row) => row.role === "seller");
  const inactiveLimit = now - INACTIVE_DAYS * DAY;
  const alerts: TeamAlerts = {
    capReached: sellers
      .filter((row) => row.monthlyCap > 0 && row.spentMonth / row.monthlyCap >= CAP_ALERT)
      .map((row) => ({ userId: row.userId, name: row.name, email: row.email, businessId: row.businessId, businessName: row.businessName, cap: row.monthlyCap, spent: row.spentMonth, percent: Math.round((row.spentMonth / row.monthlyCap) * 100) }))
      .sort((a, b) => b.percent - a.percent).slice(0, ALERT_LIST_MAX),
    expiredInvites: expiredAll.slice(0, ALERT_LIST_MAX).map((row) => ({
      id: row.id, businessId: row.business, businessName: str(row.expand?.business?.name) || businessInfo.get(row.business)?.name || "", role: row.role, kind: row.kind, email: str(row.email, 254), expiresAt: row.expires_at ?? "",
    })),
    expiredInvitesTotal: expiredAll.length,
    // Un vendedor recién sumado no cuenta como inactivo hasta cumplir 14 días en el negocio.
    inactiveSellers: sellerStats
      .filter((row) => {
        const joined = time(members.get(memberKey(row.businessId, row.userId))?.created);
        return (!row.lastActivity || time(row.lastActivity) < inactiveLimit) && joined < inactiveLimit;
      })
      .sort((a, b) => time(a.lastActivity) - time(b.lastActivity))
      .slice(0, ALERT_LIST_MAX)
      .map((row) => ({ userId: row.userId, name: row.name, email: row.email, businessId: row.businessId, businessName: row.businessName, lastActivity: row.lastActivity })),
  };

  const rows = [...stats.values()];
  const unavailable: Unavailable[] = [
    ...(membersScan.unavailable ? ["business_members" as const] : []),
    ...(activityScan.unavailable ? ["team_activity" as const] : []),
    ...(spendScan.unavailable ? ["credit_spend" as const] : []),
    ...(invitesScan.unavailable ? ["team_invites" as const] : []),
    ...(batchesScan.unavailable ? ["lead_batches" as const] : []),
    ...(memberAccounts === null ? ["users" as const] : []),
  ];
  return {
    range,
    generatedAt: new Date(now).toISOString(),
    truncated: membersScan.truncated || activityScan.truncated || spendScan.truncated || invitesScan.truncated || batchesScan.truncated,
    unavailable,
    kpis: {
      teamBusinesses: teamBusinessIds.length,
      admins: rows.filter((row) => row.role === "admin").length,
      sellers: rows.filter((row) => row.role === "seller").length,
      memberAccounts: memberAccounts ?? 0,
      activeSellers: rows.filter((row) => row.role === "seller" && row.actions > 0).length,
      invitesCreated,
      invitesAccepted,
      invitesExpired: invitesInRange.filter(expiredInvite).length,
      acceptanceRate: invitesCreated ? invitesAccepted / invitesCreated : null,
      creditsMembers: round(creditsMembers),
      creditsOwners: round(creditsOwners),
      messagesWhatsapp: rows.filter((row) => row.role === "seller").reduce((sum, row) => sum + row.whatsapp, 0),
      messagesEmail: rows.filter((row) => row.role === "seller").reduce((sum, row) => sum + row.emails, 0),
    },
    sellers: ranking,
    businesses,
    alerts,
  };
}

// ---------- timeline de actividad por negocio ----------

export type TeamActivityQuery = { businessId: string; member: string; action: string; from: Date | null; to: Date | null; page: number };
export type TeamActivityItem = {
  id: string; actorId: string; actorName: string; actorEmail: string; role: string; action: string; targetType: string; targetId: string; credits: number;
  meta: Record<string, string | number | boolean>; created: string;
};
export type TeamActivityMember = { id: string; name: string; email: string; role: string };
export type TeamActivityPage = {
  business: { id: string; name: string };
  members: TeamActivityMember[];
  items: TeamActivityItem[];
  page: number;
  totalPages: number;
  totalItems: number;
  unavailable: boolean;
};

type ActivityRow = {
  id: string; actor: string; role?: string; action: string; target_type?: string; target_id?: string; credits?: number; meta?: unknown; created: string;
  expand?: { actor?: { id: string; email?: string; name?: string } };
};

export function isTeamAction(value: string) {
  return (TEAM_ACTIONS as readonly string[]).includes(value);
}

/** Plain dates (yyyy-mm-dd) cover the whole day in UTC; null = not set, undefined = invalid. */
export function parseDateParam(value: string | null, endOfDay: boolean) {
  if (!value) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z` : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function activityFilter(query: Omit<TeamActivityQuery, "page">) {
  return [
    `business = ${filterString(query.businessId)}`,
    query.member && `actor = ${filterString(query.member)}`,
    query.action && `action = ${filterString(query.action)}`,
    query.from && `created >= ${filterString(pocketBaseDate(query.from))}`,
    query.to && `created <= ${filterString(pocketBaseDate(query.to))}`,
  ].filter(Boolean).join(" && ");
}

const ACTIVITY_FIELDS = "id,actor,role,action,target_type,target_id,credits,meta,created,expand.actor.id,expand.actor.email,expand.actor.name";

function scalarMeta(value: unknown) {
  const clean: Record<string, string | number | boolean> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return clean;
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 12)) {
    if (typeof item === "string") clean[key.slice(0, 40)] = item.slice(0, 120);
    else if (typeof item === "number" && Number.isFinite(item)) clean[key.slice(0, 40)] = item;
    else if (typeof item === "boolean") clean[key.slice(0, 40)] = item;
  }
  return clean;
}

function toActivityItem(row: ActivityRow): TeamActivityItem {
  return {
    id: row.id, actorId: row.actor, actorName: str(row.expand?.actor?.name), actorEmail: str(row.expand?.actor?.email), role: str(row.role, 20), action: str(row.action, 60),
    targetType: str(row.target_type, 40), targetId: str(row.target_id, 60), credits: num(row.credits), meta: scalarMeta(row.meta), created: row.created,
  };
}

/** Datos del negocio y de sus miembros activos (filtro por miembro); null si el negocio no existe. */
async function loadBusinessHead(businessId: string) {
  const business = await listRecords<{ id: string; name?: string }>("businesses", { perPage: 1, skipTotal: 1, fields: "id,name", filter: `id = ${filterString(businessId)}` });
  const head = business.items[0];
  if (!head) return null;
  const members = await scan<MemberRecord>("business_members", {
    filter: `business = ${filterString(businessId)} && active = true`, sort: "created", expand: "user", fields: "id,business,user,role,expand.user.id,expand.user.email,expand.user.name",
  }, 2);
  return {
    business: { id: head.id, name: str(head.name) },
    members: members.items.map((row) => ({ id: row.user, name: str(row.expand?.user?.name), email: str(row.expand?.user?.email), role: str(row.role, 20) })),
  };
}

/** Timeline paginada (25 por página, más nueva primero) de un negocio; null si el negocio no existe. */
export async function listTeamActivity(query: TeamActivityQuery): Promise<TeamActivityPage | null> {
  const head = await loadBusinessHead(query.businessId);
  if (!head) return null;
  try {
    const result = await listRecords<ActivityRow>("team_activity", {
      page: query.page, perPage: ACTIVITY_PER_PAGE, sort: "-created,-id", filter: activityFilter(query), fields: ACTIVITY_FIELDS, expand: "actor",
    });
    return { ...head, items: result.items.map(toActivityItem), page: result.page, totalPages: Math.max(1, result.totalPages), totalItems: result.totalItems, unavailable: false };
  } catch (error) {
    if (!missing(error)) throw error;
    return { ...head, items: [], page: 1, totalPages: 1, totalItems: 0, unavailable: true };
  }
}

// ---------- CSV ----------

type CsvTable = { columns: string[]; rows: (string | number)[][] };

/** RFC 4180 + BOM; celdas que una planilla correría como fórmula llevan apóstrofe (misma regla que export-rows). */
export function tableToCsv(table: CsvTable) {
  const cell = (value: string | number) => {
    let text = String(value ?? "");
    if (/^[=@\t\r]/.test(text) || /^[+-](?![\d\s().-]+$)/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `﻿${[table.columns, ...table.rows].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}

export async function activityCsvTable(query: Omit<TeamActivityQuery, "page">): Promise<CsvTable | null> {
  const head = await loadBusinessHead(query.businessId);
  if (!head) return null;
  const result = await scan<ActivityRow>("team_activity", { filter: activityFilter(query), sort: "-created,-id", fields: ACTIVITY_FIELDS, expand: "actor" }, EXPORT_MAX_ROWS / SCAN_PAGE);
  return {
    columns: ["created", "business", "actor_name", "actor_email", "role", "action", "target_type", "target_id", "credits", "meta"],
    rows: result.items.slice(0, EXPORT_MAX_ROWS).map((row) => {
      const item = toActivityItem(row);
      return [item.created, head.business.name, item.actorName, item.actorEmail, item.role, item.action, item.targetType, item.targetId, item.credits, JSON.stringify(item.meta)];
    }),
  };
}

export function sellersCsvTable(overview: TeamsOverview): CsvTable {
  return {
    columns: ["name", "email", "business", "role", "credits", "searches", "leads", "whatsapp", "emails", "status_changes", "actions", "last_activity", "monthly_cap", "spent_month"],
    rows: overview.sellers.map((row) => [row.name, row.email, row.businessName, row.role, row.credits, row.searches, row.leads, row.whatsapp, row.emails, row.statusChanges, row.actions, row.lastActivity, row.monthlyCap, row.spentMonth]),
  };
}

export function businessesCsvTable(overview: TeamsOverview): CsvTable {
  return {
    columns: ["business", "owner_name", "owner_email", "admins", "sellers", "actions", "member_credits", "owner_credits", "last_activity"],
    rows: overview.businesses.map((row) => [row.name, row.ownerName, row.ownerEmail, row.admins, row.sellers, row.actions, row.memberCredits, row.ownerCredits, row.lastActivity]),
  };
}
