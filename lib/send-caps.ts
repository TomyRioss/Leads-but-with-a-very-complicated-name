// Topes de envío configurables por el dueño. Funciones puras (el selfcheck las corre con node plano).
// Todo tope es OPCIONAL (0 = sin tope) y solo achica el cupo mensual del plan (lib/plans.ts), que siempre manda.
//   - Por cuenta (número de WhatsApp / cuenta Gmail del negocio): máximo por día, sumando a todos los vendedores que la usan.
//   - Por vendedor: máximo diario y mensual, por canal, sumando todas las cuentas con las que envía en ese negocio.
// El día y el mes son los de America/Argentina/Buenos_Aires (lib/channel-accounts.ts buenosAiresDay).

import type { SendChannel } from "./channel-accounts";

export const SEND_CAP_MAX = 1_000_000;
export const SEND_CAP_KINDS = ["account_daily", "seller_daily", "seller_monthly"] as const;
export type SendCapKind = (typeof SEND_CAP_KINDS)[number];
/** Código de error de contrato (API y filas de "Programados"): `send_cap_<canal>_<tope>`. Traducido en SendCaps.errors. */
export type SendCapCode = `send_cap_${SendChannel}_${SendCapKind}`;

export const sendCapCode = (channel: SendChannel, kind: SendCapKind): SendCapCode => `send_cap_${channel}_${kind}`;
const CODE = /^send_cap_(email|whatsapp)_(account_daily|seller_daily|seller_monthly)$/;
export const isSendCapCode = (value: unknown): value is SendCapCode => typeof value === "string" && CODE.test(value);

const CHANNEL_NAME: Record<SendChannel, string> = { email: "Gmail", whatsapp: "WhatsApp" };
const KIND_TEXT: Record<SendCapKind, string> = {
  account_daily: "the daily limit of this account set by the business owner",
  seller_daily: "the daily limit the business owner set for this team member",
  seller_monthly: "the monthly limit the business owner set for this team member",
};
/** Texto en inglés del tope alcanzado (MCP y logs); la app lo muestra traducido con SendCaps.errors. */
export function sendCapText(code: SendCapCode): string {
  const match = CODE.exec(code);
  return match ? `Sending limit reached on ${CHANNEL_NAME[match[1] as SendChannel]}: ${KIND_TEXT[match[2] as SendCapKind]}.` : "Sending limit reached.";
}

/** Topes vigentes de un envío; 0 = sin tope. */
export type SendCaps = { accountDaily: number; sellerDaily: number; sellerMonthly: number };
/** Lo ya enviado, contando todos los vendedores en la cuenta (`accountToday`) y solo a quien envía en lo demás. */
export type SendUsage = { accountToday: number; sellerToday: number; sellerMonth: number };
export const NO_CAPS: SendCaps = { accountDaily: 0, sellerDaily: 0, sellerMonthly: 0 };

/** Tope guardado → entero 0..SEND_CAP_MAX (lo inválido es 0 = sin tope). */
export function cleanCap(value: unknown): number {
  const cap = typeof value === "number" ? value : Number(value);
  return Number.isFinite(cap) && cap > 0 ? Math.min(SEND_CAP_MAX, Math.floor(cap)) : 0;
}

export const hasCaps = (caps: SendCaps): boolean => caps.accountDaily > 0 || caps.sellerDaily > 0 || caps.sellerMonthly > 0;

const USED_BY: Record<SendCapKind, keyof SendUsage> = { account_daily: "accountToday", seller_daily: "sellerToday", seller_monthly: "sellerMonth" };
const CAP_BY: Record<SendCapKind, keyof SendCaps> = { account_daily: "accountDaily", seller_daily: "sellerDaily", seller_monthly: "sellerMonthly" };
const used = (usage: SendUsage, kind: SendCapKind) => Math.max(0, usage[USED_BY[kind]] || 0);

/** Cuántos envíos más entran y qué tope los limita (el que menos deja; a igualdad, el de la cuenta primero). Sin topes: Infinity y null. */
export function capRoom(caps: SendCaps, usage: SendUsage): { room: number; kind: SendCapKind | null } {
  let room = Infinity;
  let kind: SendCapKind | null = null;
  for (const candidate of SEND_CAP_KINDS) {
    const cap = caps[CAP_BY[candidate]];
    if (!(cap > 0)) continue;
    const left = Math.max(0, cap - used(usage, candidate));
    if (left < room) { room = left; kind = candidate; }
  }
  return { room, kind };
}

/** Cuánto se pasó el uso (que ya incluye lo reservado) del tope más excedido; 0 si ninguno se pasó. Verificación posterior a reservar. */
export function capOverflow(caps: SendCaps, usage: SendUsage): number {
  let over = 0;
  for (const kind of SEND_CAP_KINDS) {
    const cap = caps[CAP_BY[kind]];
    if (cap > 0) over = Math.max(over, used(usage, kind) - cap);
  }
  return over;
}

/** Cuenta de envío del contador: "b:<negocio>" = la del negocio; "u:<usuario>" = la propia de un vendedor. */
export function accountKey(account: { personal: boolean; userId: string; businessId?: string }): string {
  return account.personal ? `u:${account.userId}` : `b:${account.businessId || account.userId}`;
}

// ---------- Configuración del dueño (PATCH /api/teams/send-limits) ----------

export const LIMIT_CHANNELS = ["gmail", "whatsapp"] as const;
export type LimitChannel = (typeof LIMIT_CHANNELS)[number];
export const toSendChannel = (channel: LimitChannel): SendChannel => (channel === "gmail" ? "email" : "whatsapp");

/** Campos de businesses (cuenta) y de business_members (vendedor) donde se guarda cada tope. */
export const accountCapField = (channel: LimitChannel) => `${channel}_daily_cap` as const;
export const memberCapField = (channel: LimitChannel, period: "daily" | "monthly") => `${channel}_${period}_cap` as const;

export type SendLimitsPatch = {
  /** Máximo diario del número / cuenta del negocio, por canal. */
  account?: Partial<Record<LimitChannel, number>>;
  /** Topes de un vendedor (id de su fila en business_members): por canal, diario y/o mensual. */
  member?: { id: string; caps: Partial<Record<LimitChannel, { daily?: number; monthly?: number }>> };
};

const isCap = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= SEND_CAP_MAX;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Body de PATCH → cambios válidos; null si no es objeto, no trae nada o algún valor no es un entero 0..SEND_CAP_MAX (0 = quitar el tope). */
export function parseSendLimitsPatch(raw: unknown): SendLimitsPatch | null {
  if (!isObject(raw)) return null;
  const patch: SendLimitsPatch = {};
  if (raw.account !== undefined) {
    if (!isObject(raw.account)) return null;
    const account: NonNullable<SendLimitsPatch["account"]> = {};
    for (const channel of LIMIT_CHANNELS) {
      const value = raw.account[channel];
      if (value === undefined) continue;
      if (!isCap(value)) return null;
      account[channel] = value;
    }
    if (Object.keys(account).length) patch.account = account;
  }
  if (raw.member !== undefined) {
    if (!isObject(raw.member) || typeof raw.member.id !== "string" || !/^[a-zA-Z0-9]{15}$/.test(raw.member.id)) return null;
    const caps: NonNullable<SendLimitsPatch["member"]>["caps"] = {};
    for (const channel of LIMIT_CHANNELS) {
      const entry = raw.member[channel];
      if (entry === undefined) continue;
      if (!isObject(entry)) return null;
      const values: { daily?: number; monthly?: number } = {};
      for (const period of ["daily", "monthly"] as const) {
        if (entry[period] === undefined) continue;
        if (!isCap(entry[period])) return null;
        values[period] = entry[period] as number;
      }
      if (Object.keys(values).length) caps[channel] = values;
    }
    if (Object.keys(caps).length) patch.member = { id: raw.member.id, caps };
  }
  return patch.account || patch.member ? patch : null;
}

// ---------- Medidores (GET /api/lead-suite/chat/usage → send) ----------

export type ChannelSendUsage = {
  /** Cuenta del negocio (su Gmail / su número): enviados hoy sumando a todos los vendedores, y su máximo diario (0 = sin tope). */
  business: { today: number; cap: number };
  /** Cuenta propia del vendedor (enviados hoy); null = no es vendedor. */
  own: { today: number } | null;
  /** Topes propios del vendedor y lo que usó; null = no es vendedor o no tiene topes. */
  seller: { today: number; month: number; dailyCap: number; monthlyCap: number } | null;
};
export type SendUsageView = Record<SendChannel, ChannelSendUsage>;

export type MeterLine = { key: "accountToday" | "accountTodayCap" | "ownToday" | "sellerDaily" | "sellerMonthly"; values: Record<string, number> };

/** Líneas del medidor de un canal: enviado hoy por la cuenta del negocio (todo el equipo), la cuenta propia y los topes del vendedor con su uso. */
export function meterLines(usage: ChannelSendUsage | undefined): MeterLine[] {
  if (!usage) return [];
  const lines: MeterLine[] = [usage.business.cap > 0 ? { key: "accountTodayCap", values: { count: usage.business.today, cap: usage.business.cap } } : { key: "accountToday", values: { count: usage.business.today } }];
  if (usage.own) lines.push({ key: "ownToday", values: { count: usage.own.today } });
  if (usage.seller?.dailyCap) lines.push({ key: "sellerDaily", values: { used: usage.seller.today, cap: usage.seller.dailyCap } });
  if (usage.seller?.monthlyCap) lines.push({ key: "sellerMonthly", values: { used: usage.seller.month, cap: usage.seller.monthlyCap } });
  return lines;
}
