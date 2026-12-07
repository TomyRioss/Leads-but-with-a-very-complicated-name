import { FOLLOWUP_DEFAULT_STEPS, FOLLOWUP_FREE_STEPS, FOLLOWUP_MAX_DAYS, followupMaxSteps } from "@/lib/plans";

// Seguimiento automático de Lead Suite: reglas puras (fechas de los pasos, límites por plan, cancelación). Sin I/O:
// el selfcheck las corre con node plano. La persistencia y el envío viven en lib/server/followups*.ts y scheduled-messages.ts.

export const DEFAULT_FOLLOWUP_TIMEZONE = "America/Argentina/Buenos_Aires";
export const DEFAULT_FOLLOWUP_HOUR = 10;
const DAY_MS = 86_400_000;
/** Un paso se materializa (fila programada + texto de IA) cuando falta como mucho esto para su hora. */
export const FOLLOWUP_HORIZON_MS = 30 * 60_000;
/** Un paso que se perdió por más de esto (servidor caído) se omite en vez de enviarse a deshoras. */
export const FOLLOWUP_LATE_GRACE_MS = 12 * 60 * 60_000;

export type FollowupChannel = "whatsapp" | "email";

/** Regla de seguimiento de un negocio. `steps` = días después del primer contacto (1..7, ascendentes). */
export type FollowupRule = {
  enabled: boolean;
  /** ISO de cuando se activó: solo cuentan leads cuyo PRIMER contacto es posterior. "" si nunca se activó. */
  enabledAt: string;
  steps: number[];
  /** Hora local de envío, 0..23. */
  sendHour: number;
  timezone: string;
  /** Plantillas de tipo "seguimiento" (ids) por canal; "" = la más reciente del canal, o ninguna. */
  templateWhatsapp: string;
  templateGmail: string;
};

/** Respuesta de GET/PUT /api/lead-suite/followups. */
export type FollowupState = {
  /** false = la colección todavía no existe (migración sin aplicar). */
  available: boolean;
  hasPlan: boolean;
  limits: { maxDays: number; maxSteps: number; /** false = sin plan: un solo paso, al día siguiente. */ configurable: boolean };
  rule: FollowupRule;
  /** Plantillas de seguimiento del negocio activo, para los selectores. */
  templates: { id: string; name: string; channel: "gmail" | "whatsapp" }[];
};

export const ID_PATTERN = /^[a-zA-Z0-9]{15}$/;

export function defaultFollowupRule(hasPlan: boolean): FollowupRule {
  return { enabled: false, enabledAt: "", steps: [...(hasPlan ? FOLLOWUP_DEFAULT_STEPS : FOLLOWUP_FREE_STEPS)], sendHour: DEFAULT_FOLLOWUP_HOUR, timezone: DEFAULT_FOLLOWUP_TIMEZONE, templateWhatsapp: "", templateGmail: "" };
}

export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Pasos válidos para el plan: sin plan siempre [1]; con plan enteros 1..7 únicos y ascendentes, hasta el tope.
 * Un valor inválido o vacío devuelve null (el caller responde 400).
 */
export function normalizeSteps(raw: unknown, hasPlan: boolean): number[] | null {
  if (!hasPlan) return [...FOLLOWUP_FREE_STEPS];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > followupMaxSteps(true)) return null;
  const days = raw.map((value) => (typeof value === "number" && Number.isInteger(value) ? value : NaN));
  if (days.some((day) => !(day >= 1 && day <= FOLLOWUP_MAX_DAYS))) return null;
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  return sorted.length === days.length ? sorted : null;
}

export type FollowupRuleInput = Partial<Pick<FollowupRule, "enabled" | "steps" | "sendHour" | "timezone" | "templateWhatsapp" | "templateGmail">>;

/** Body de PUT /api/lead-suite/followups → campos válidos, o null si algo no cumple. */
export function parseFollowupInput(raw: unknown, hasPlan: boolean): FollowupRuleInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const out: FollowupRuleInput = {};
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== "boolean") return null;
    out.enabled = input.enabled;
  }
  if (input.steps !== undefined) {
    const steps = normalizeSteps(input.steps, hasPlan);
    if (!steps) return null;
    out.steps = steps;
  }
  if (input.sendHour !== undefined) {
    if (typeof input.sendHour !== "number" || !Number.isInteger(input.sendHour) || input.sendHour < 0 || input.sendHour > 23) return null;
    out.sendHour = input.sendHour;
  }
  if (input.timezone !== undefined) {
    if (!isValidTimezone(input.timezone)) return null;
    out.timezone = input.timezone;
  }
  for (const key of ["templateWhatsapp", "templateGmail"] as const) {
    if (input[key] === undefined) continue;
    const value = input[key];
    if (typeof value !== "string" || (value !== "" && !ID_PATTERN.test(value))) return null;
    out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

/** La regla tal como rige HOY para el plan: al bajar de plan los pasos sobrantes dejan de contar. */
export function effectiveRule(rule: FollowupRule, hasPlan: boolean): FollowupRule {
  const max = followupMaxSteps(hasPlan);
  const steps = hasPlan ? rule.steps.slice(0, max) : [...FOLLOWUP_FREE_STEPS];
  return { ...rule, steps: steps.length ? steps : [...(hasPlan ? FOLLOWUP_DEFAULT_STEPS : FOLLOWUP_FREE_STEPS)].slice(0, max) };
}

// ---------- Fechas ----------

type Zoned = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function zonedParts(ms: number, timeZone: string): Zoned {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute"), second: get("second") };
}

/** Instante UTC (ms) de la hora de pared `year-month-day hour:00` en `timeZone`. `day` puede salirse del mes (se normaliza). */
export function zonedWallToUtc(year: number, month: number, day: number, hour: number, timeZone: string): number {
  const wall = Date.UTC(year, month - 1, day, hour);
  let utc = wall;
  // Dos pasadas: el desfase del huso se mide en el instante estimado (cubre cambios de horario).
  for (let i = 0; i < 2; i++) {
    const z = zonedParts(utc, timeZone);
    utc += wall - Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  }
  return utc;
}

export type FollowupSlot = { /** Posición del paso en la regla, desde 1: forma parte de la clave de idempotencia. */ step: number; /** Día de la regla (días desde el primer contacto). */ day: number; at: number };

/**
 * Cuándo cae cada paso: el día `d` después del primer contacto, a `sendHour` hora local. Garantías:
 * nunca pasa de primer contacto + FOLLOWUP_MAX_DAYS (si la hora de ese día lo pasa, el paso va el día anterior) y
 * los pasos quedan estrictamente crecientes y posteriores al primer contacto (los que colisionan se omiten).
 */
export function followupSlots(firstContactIso: string, steps: readonly number[], sendHour: number, timeZone: string): FollowupSlot[] {
  const first = Date.parse(firstContactIso);
  if (!Number.isFinite(first)) return [];
  const limit = first + FOLLOWUP_MAX_DAYS * DAY_MS;
  const local = zonedParts(first, timeZone);
  const slots: FollowupSlot[] = [];
  let previous = first;
  steps.forEach((day, index) => {
    let at = zonedWallToUtc(local.year, local.month, local.day + day, sendHour, timeZone);
    if (at > limit) at = zonedWallToUtc(local.year, local.month, local.day + day - 1, sendHour, timeZone);
    if (at <= previous || at > limit) return;
    slots.push({ step: index + 1, day, at });
    previous = at;
  });
  return slots;
}

/** Pasos que hay que materializar ahora: ya dentro del horizonte y sin haberse pasado de la tolerancia. */
export function dueSlots(slots: readonly FollowupSlot[], now: number): FollowupSlot[] {
  return slots.filter((slot) => slot.at <= now + FOLLOWUP_HORIZON_MS && slot.at >= now - FOLLOWUP_LATE_GRACE_MS);
}

export type ContactEvent = { leadId: string; contactedAt: string; status: string };

/**
 * Primer contacto saliente de cada lead (estado "contacted"), solo de los leads cuyo primer contacto es posterior a la activación
 * de la regla: un lead ya contactado antes de activar no recibe seguimientos.
 */
export function firstContacts(events: readonly ContactEvent[], enabledAtIso: string): Map<string, string> {
  const enabledAt = Date.parse(enabledAtIso);
  if (!Number.isFinite(enabledAt)) return new Map();
  const first = new Map<string, number>();
  for (const event of events) {
    if (event.status !== "contacted") continue;
    const time = Date.parse(event.contactedAt);
    if (!Number.isFinite(time)) continue;
    const known = first.get(event.leadId);
    if (known === undefined || time < known) first.set(event.leadId, time);
  }
  const result = new Map<string, string>();
  for (const [leadId, time] of first) if (time >= enabledAt) result.set(leadId, new Date(time).toISOString());
  return result;
}

// ---------- Cancelación ----------

export type FollowupBlockReason = "disabled" | "over_limit" | "archived" | "replied" | "closed" | "too_late";

/** Estados con los que el lead ya respondió o el trato terminó: el seguimiento se frena. */
const STOPPING_STATUSES = new Set(["replied", "meeting", "won", "lost"]);

export type FollowupGateInput = {
  ruleEnabled: boolean;
  /** Posición del paso (1..n). */
  step: number;
  /** Tope del plan HOY. */
  maxSteps: number;
  contactStatus: string;
  archived: boolean;
  /** Existe un contacto "replied" del lead. */
  hasReply: boolean;
  firstContactAt: string;
  sendAt: number;
};

/** Motivo para NO enviar el seguimiento (se chequea justo antes de enviar), o null si puede salir. */
export function followupBlockReason(input: FollowupGateInput): FollowupBlockReason | null {
  if (!input.ruleEnabled) return "disabled";
  if (input.step > input.maxSteps) return "over_limit";
  if (input.archived) return "archived";
  if (input.hasReply || input.contactStatus === "replied") return "replied";
  if (STOPPING_STATUSES.has(input.contactStatus)) return "closed";
  const first = Date.parse(input.firstContactAt);
  if (Number.isFinite(first) && input.sendAt > first + FOLLOWUP_MAX_DAYS * DAY_MS) return "too_late";
  return null;
}

// ---------- Claves ----------

/** card_ref de una fila de seguimiento; el índice único (user, card_ref) la hace idempotente. */
export const followupCardRef = (leadId: string, channel: FollowupChannel, step: number) => `fu:${leadId}:${channel}:${step}`;

/** Canal elegido: WhatsApp si se puede, si no email; nunca los dos. */
export function pickFollowupChannel(opts: { whatsapp: boolean; email: boolean }): FollowupChannel | null {
  return opts.whatsapp ? "whatsapp" : opts.email ? "email" : null;
}
