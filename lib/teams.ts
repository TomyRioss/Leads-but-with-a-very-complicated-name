// Equipos: roles, permisos y tope mensual de créditos. Funciones puras (el selfcheck las corre con node plano).

export const TEAM_ROLES = ["owner", "admin", "seller"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
/** Roles que se pueden asignar por invitación o edición (owner solo es el dueño del negocio). */
export const INVITE_ROLES = ["admin", "seller"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export type Permission = "billing" | "integrations_manage" | "business_config" | "business_delete" | "team_manage" | "leads_all";

const GRANTS: Record<TeamRole, readonly Permission[]> = {
  owner: ["billing", "integrations_manage", "business_config", "business_delete", "team_manage", "leads_all"],
  // Admin: todo menos facturación y borrar el negocio.
  admin: ["integrations_manage", "business_config", "team_manage", "leads_all"],
  // Seller: usa lo conectado y ve solo los lotes que creó.
  seller: [],
};

export const isTeamRole = (value: unknown): value is TeamRole => typeof value === "string" && (TEAM_ROLES as readonly string[]).includes(value);
export const isInviteRole = (value: unknown): value is InviteRole => value === "admin" || value === "seller";

/** Sin rol (sin acceso) nunca puede nada. */
export function can(role: TeamRole | null | undefined, permission: Permission): boolean {
  return role ? GRANTS[role].includes(permission) : false;
}

/** Quién gestiona a quién: nadie toca al owner; el owner gestiona admins y vendedores; el admin solo vendedores (no a otros admins ni sus topes). */
export function canManageTarget(actorRole: TeamRole | null | undefined, targetRole: TeamRole): boolean {
  if (!can(actorRole, "team_manage") || targetRole === "owner") return false;
  return actorRole === "owner" || targetRole === "seller";
}

/** Solo el owner da el rol admin (por invitación o edición): un admin no puede crear admins. */
export const canGrantRole = (actorRole: TeamRole | null | undefined, role: InviteRole): boolean => (role === "admin" ? actorRole === "owner" : can(actorRole, "team_manage"));

/** Tope de miembros activos por negocio y de invitaciones por mail por negocio y día. */
export const TEAM_MEMBERS_MAX = 200;
export const INVITE_MAIL_DAILY_MAX = 50;

const BUENOS_AIRES_OFFSET_HOURS = 3; // UTC-3 sin horario de verano

/** Inicio (ISO UTC) del mes calendario de `now` en hora de Buenos Aires: el mismo mes que usa el cupo de WhatsApp. */
export function monthStartIso(now: Date = new Date()): string {
  const local = new Date(now.getTime() - BUENOS_AIRES_OFFSET_HOURS * 3_600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1, BUENOS_AIRES_OFFSET_HOURS)).toISOString();
}

/** Tope mensual: 0 (o inválido) = sin tope. Permite el gasto si lo ya gastado más lo pedido no supera el tope. */
export function capAllows(cap: number, spent: number, amount: number): boolean {
  if (!Number.isFinite(cap) || cap <= 0) return true;
  const used = Number.isFinite(spent) ? Math.max(0, spent) : 0;
  const asked = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  return used + asked <= cap;
}

/** Créditos que le quedan a un miembro este mes; Infinity sin tope. */
export function capRemaining(cap: number, spent: number): number {
  if (!Number.isFinite(cap) || cap <= 0) return Infinity;
  return Math.max(0, cap - Math.max(0, Number.isFinite(spent) ? spent : 0));
}

/** monthly_cap guardado → entero >= 0 (los inválidos son 0 = sin tope). */
export function normalizeCap(value: unknown): number {
  const cap = typeof value === "number" ? value : Number(value);
  return Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : 0;
}

export const INVITE_DAYS = 7;
export const inviteExpiresAt = (now: Date = new Date()) => new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString();

// ---------- Actividad del equipo ----------

export const TEAM_ACTIONS = [
  "lead_search", "people_search", "lead_analysis", "leadtita_message", "lead_status_change", "lead_update", "lead_contact_note",
  "message_sent_whatsapp", "message_sent_email", "message_scheduled", "campaign_create", "proposal_create", "export_csv", "export_xlsx",
  "invite_created", "invite_revoked", "member_joined", "member_updated", "member_removed", "business_switch", "credits_refund",
] as const;
export type TeamAction = (typeof TEAM_ACTIONS)[number];

export type ActivityActor = { businessId: string; actorId?: string; ownerUserId?: string; userId?: string; role?: TeamRole };
export type ActivityOptions = { targetType?: string; targetId?: string; credits?: number; meta?: Record<string, unknown> };

const META_MAX = 1500;
const clip = (value: string, max: number) => value.slice(0, max);

/** meta chico: solo escalares cortos (nunca textos largos ni objetos anidados) y como mucho META_MAX caracteres serializados. */
export function sanitizeMeta(meta: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};
  if (!meta) return clean;
  for (const [key, value] of Object.entries(meta).slice(0, 12)) {
    if (typeof value === "string") clean[clip(key, 40)] = clip(value, 120);
    else if (typeof value === "number" && Number.isFinite(value)) clean[clip(key, 40)] = value;
    else if (typeof value === "boolean") clean[clip(key, 40)] = value;
  }
  while (JSON.stringify(clean).length > META_MAX) delete clean[Object.keys(clean).at(-1) as string];
  return clean;
}

/** Registro de team_activity a partir del scope; null si no hay negocio o actor (nada que trazar). */
export function buildActivityRecord(scope: ActivityActor, action: TeamAction, options: ActivityOptions = {}): Record<string, unknown> | null {
  const actor = scope.actorId ?? scope.userId ?? "";
  if (!scope.businessId || !actor) return null;
  const credits = typeof options.credits === "number" && Number.isFinite(options.credits) ? options.credits : 0;
  return {
    business: scope.businessId,
    actor,
    owner: scope.ownerUserId ?? scope.userId ?? actor,
    role: scope.role ?? "owner",
    action,
    target_type: clip(options.targetType ?? "", 40),
    target_id: clip(options.targetId ?? "", 60),
    credits,
    meta: sanitizeMeta(options.meta),
  };
}

/** Nombre libre (negocio, quien invita) apto para el mail: sin URLs, saltos de línea ni caracteres de control, en una línea y recortado. */
export function cleanMailLabel(value: string | undefined, max = 60): string {
  return (value ?? "")
    .replace(/(?:https?:\/\/|www\.)\S*/gi, " ")
    .replace(/[\u0000-\u001f\u007f\u2028\u2029<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}
