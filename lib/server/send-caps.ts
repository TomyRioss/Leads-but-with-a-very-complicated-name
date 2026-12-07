import "server-only";
import { buenosAiresDay, cleanSendCount, type SendChannel } from "@/lib/channel-accounts";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import {
  accountCapField, accountKey, capOverflow, capRoom, cleanCap, hasCaps, LIMIT_CHANNELS, memberCapField, sendCapCode,
  type ChannelSendUsage, type LimitChannel, type SendCapCode, type SendCaps, type SendLimitsPatch, type SendUsage, type SendUsageView,
} from "@/lib/send-caps";

// Contadores de envío y topes (lib/send-caps.ts). Un contador por día (hora de Buenos Aires), cuenta de envío, canal y quien envía: de ahí salen
//  - "enviado hoy" de cada número / cuenta Gmail, sumando a todos los vendedores,
//  - el tope diario por cuenta (businesses.*_daily_cap) y los topes diario / mensual por vendedor (business_members.*_cap).
// Cada envío RESERVA antes de salir (incremento atómico `sent+`, después se verifica y se devuelve el exceso: dos pedidos a la vez solo pueden
// quedarse cortos, nunca pasarse) y `settle` devuelve lo que no salió. El tope mensual del plan se valida aparte y siempre manda.

const RECORDS = "/api/collections/send_counters/records";
const quote = (value: string) => JSON.stringify(value);
const ID = /^[a-zA-Z0-9]{15}$/;
const isMissing = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 404;
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0);
const PAGE = 500;
const MAX_PAGES = 6;

type CounterRow = { id: string; sent?: unknown; sender?: string; day?: string; account?: string; channel?: string; business?: string };
type CounterKey = { business: string; account: string; channel: SendChannel; sender: string; day: string };

/** Cuenta (resuelta por resolveSendAccount) y quien envía. `businessId` = negocio por el que sale el envío. */
export type SendCapContext = {
  channel: SendChannel;
  account: { userId: string; businessId?: string; personal: boolean };
  /** Quien envía (users.id). */
  actorId: string;
  /** Dueño del negocio (el que paga). Si coincide con `actorId` no hay topes por vendedor. */
  ownerId: string;
  businessId?: string;
};

export class SendCapError extends Error {
  readonly code: SendCapCode;
  constructor(code: SendCapCode) { super(code); this.code = code; this.name = "SendCapError"; }
}

const monthStartDay = (day: string) => `${day.slice(0, 7)}-01`;
const keyOf = (ctx: SendCapContext, day: string): CounterKey => ({ business: ctx.businessId ?? ctx.account.businessId ?? "", account: accountKey(ctx.account), channel: ctx.channel, sender: ctx.actorId, day });

// ---------- Contadores ----------

async function listRows(filter: string): Promise<CounterRow[]> {
  const rows: CounterRow[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const params = new URLSearchParams({ filter, fields: "id,sent,sender,day,account,channel,business", page: String(page), perPage: String(PAGE), skipTotal: "1" });
    const result = await pocketBaseFetch<{ items: CounterRow[] }>(`${RECORDS}?${params}`);
    rows.push(...result.items);
    if (result.items.length < PAGE) break;
  }
  return rows;
}

const keyFilter = (key: CounterKey) => `business = ${quote(key.business)} && account = ${quote(key.account)} && channel = ${quote(key.channel)} && sender = ${quote(key.sender)} && day = ${quote(key.day)}`;

async function rowFor(key: CounterKey): Promise<CounterRow> {
  const find = async () => (await pocketBaseFetch<{ items: CounterRow[] }>(`${RECORDS}?${new URLSearchParams({ filter: keyFilter(key), fields: "id", perPage: "1", skipTotal: "1" })}`)).items[0] ?? null;
  const existing = await find();
  if (existing) return existing;
  try {
    return await pocketBaseFetch<CounterRow>(RECORDS, { method: "POST", body: JSON.stringify({ ...key, sent: 0 }) });
  } catch (error) {
    // Otra request creó la fila primero (índice único).
    const raced = await find();
    if (raced) return raced;
    throw error;
  }
}

/** Suma `delta` (negativo = devolver) al contador de la clave. Atómico en la base. */
async function bump(key: CounterKey, delta: number): Promise<void> {
  if (!delta) return;
  const row = await rowFor(key);
  await pocketBaseFetch(`${RECORDS}/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ [`sent${delta > 0 ? "+" : "-"}`]: Math.abs(delta) }) });
}

const sum = (rows: CounterRow[]) => rows.reduce((total, row) => total + num(row.sent), 0);

/** Enviados hoy por una cuenta de envío (todos los vendedores que la usan). */
async function accountToday(account: string, channel: SendChannel, day: string): Promise<number> {
  return sum(await listRows(`account = ${quote(account)} && channel = ${quote(channel)} && day = ${quote(day)}`));
}

/** Enviados hoy y en el mes por quien envía en el negocio, con cualquiera de sus cuentas. */
async function sellerUsage(business: string, sender: string, channel: SendChannel, day: string): Promise<{ today: number; month: number }> {
  const rows = await listRows(`business = ${quote(business)} && sender = ${quote(sender)} && channel = ${quote(channel)} && day >= ${quote(monthStartDay(day))}`);
  return { today: sum(rows.filter((row) => row.day === day)), month: sum(rows) };
}

// ---------- Topes configurados ----------

const memberFields = LIMIT_CHANNELS.flatMap((channel) => [memberCapField(channel, "daily"), memberCapField(channel, "monthly")]);
const limitChannelOf = (channel: SendChannel): LimitChannel => (channel === "email" ? "gmail" : "whatsapp");

async function readAccountCap(businessId: string, channel: SendChannel): Promise<number> {
  if (!ID.test(businessId)) return 0;
  const field = accountCapField(limitChannelOf(channel));
  try {
    const row = await pocketBaseFetch<Record<string, unknown>>(`/api/collections/businesses/records/${encodeURIComponent(businessId)}?fields=${field}`);
    return cleanCap(row[field]);
  } catch (error) {
    if (isMissing(error)) return 0;
    throw error;
  }
}

type MemberCaps = Record<LimitChannel, { daily: number; monthly: number }>;
const NO_MEMBER_CAPS: MemberCaps = { gmail: { daily: 0, monthly: 0 }, whatsapp: { daily: 0, monthly: 0 } };

const memberCapsOf = (row: Record<string, unknown>): MemberCaps => ({
  gmail: { daily: cleanCap(row.gmail_daily_cap), monthly: cleanCap(row.gmail_monthly_cap) },
  whatsapp: { daily: cleanCap(row.whatsapp_daily_cap), monthly: cleanCap(row.whatsapp_monthly_cap) },
});

/** Topes de un vendedor en el negocio. Solo el rol vendedor los tiene: dueño y admin no tienen tope propio. */
async function readSellerCaps(businessId: string, userId: string): Promise<MemberCaps> {
  if (!ID.test(businessId) || !ID.test(userId)) return NO_MEMBER_CAPS;
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && user = ${quote(userId)} && active = true`, fields: `role,${memberFields.join(",")}`, perPage: "1", skipTotal: "1" });
  try {
    const row = (await pocketBaseFetch<{ items: Record<string, unknown>[] }>(`/api/collections/business_members/records?${params}`)).items[0];
    return row && row.role === "seller" ? memberCapsOf(row) : NO_MEMBER_CAPS;
  } catch (error) {
    if (isMissing(error)) return NO_MEMBER_CAPS;
    throw error;
  }
}

const isSeller = (ctx: SendCapContext) => ctx.actorId !== ctx.ownerId;

async function readCaps(ctx: SendCapContext): Promise<SendCaps> {
  const business = ctx.businessId ?? ctx.account.businessId ?? "";
  const [accountDaily, member] = await Promise.all([
    // Solo el número / la cuenta del negocio tiene tope por cuenta; la cuenta propia de un vendedor se limita con sus topes de vendedor.
    ctx.account.personal || !business ? 0 : readAccountCap(business, ctx.channel),
    isSeller(ctx) && business ? readSellerCaps(business, ctx.actorId) : Promise.resolve(NO_MEMBER_CAPS),
  ]);
  const own = member[limitChannelOf(ctx.channel)];
  return { accountDaily, sellerDaily: own.daily, sellerMonthly: own.monthly };
}

async function readUsage(ctx: SendCapContext, caps: SendCaps, day: string): Promise<SendUsage> {
  const business = ctx.businessId ?? ctx.account.businessId ?? "";
  const [account, seller] = await Promise.all([
    caps.accountDaily > 0 ? accountToday(accountKey(ctx.account), ctx.channel, day) : Promise.resolve(0),
    caps.sellerDaily > 0 || caps.sellerMonthly > 0 ? sellerUsage(business, ctx.actorId, ctx.channel, day) : Promise.resolve({ today: 0, month: 0 }),
  ]);
  return { accountToday: account, sellerToday: seller.today, sellerMonth: seller.month };
}

/** Topes y uso actuales de un envío, sin reservar nada (para validar al programar). */
export async function peekSendCaps(ctx: SendCapContext, now: Date = new Date()): Promise<{ caps: SendCaps; usage: SendUsage }> {
  const caps = await readCaps(ctx);
  return { caps, usage: hasCaps(caps) ? await readUsage(ctx, caps, buenosAiresDay(now)) : { accountToday: 0, sellerToday: 0, sellerMonth: 0 } };
}

// ---------- Reserva ----------

export type SendReservation = {
  /** Envíos permitidos (<= pedidos). */
  readonly granted: number;
  /** Tope que recortó el pedido (granted < pedido); null si entró completo. */
  readonly code: SendCapCode | null;
  /** Se queda con `completed` envíos y devuelve el resto. Idempotente. */
  settle(completed: number): Promise<void>;
};

const nothing = (granted: number, code: SendCapCode | null): SendReservation => ({ granted, code, settle: async () => undefined });

/**
 * Reserva `requested` envíos (hasta 1000) para quien envía por esa cuenta, recortados a lo que dejen los topes del dueño (por cuenta y por
 * vendedor). Siempre cuenta (alimenta "enviado hoy"); sin topes configurados nunca rechaza. Sin la migración (colección inexistente)
 * no hay contador ni topes y el envío sigue como antes.
 * Con topes: lectura -> incremento atómico -> verificación; el exceso de pedidos simultáneos se devuelve (solo puede quedar corto).
 */
export async function reserveSend(ctx: SendCapContext, requested: number, now: Date = new Date()): Promise<SendReservation> {
  const amount = cleanSendCount(requested);
  if (!amount || !ID.test(ctx.actorId)) return nothing(0, null);
  const day = buenosAiresDay(now);
  const key = keyOf(ctx, day);
  const caps = await readCaps(ctx);
  let granted = amount;
  let code: SendCapCode | null = null;
  try {
    if (hasCaps(caps)) {
      const { room, kind } = capRoom(caps, await readUsage(ctx, caps, day));
      if (room < amount) { granted = room; code = kind ? sendCapCode(ctx.channel, kind) : null; }
      if (!granted) return nothing(0, code);
    }
    await bump(key, granted);
    if (hasCaps(caps)) {
      const over = capOverflow(caps, await readUsage(ctx, caps, day));
      if (over > 0) {
        const refund = Math.min(granted, over);
        await bump(key, -refund).catch(() => undefined);
        granted -= refund;
        const { kind } = capRoom(caps, await readUsage(ctx, caps, day).catch(() => ({ accountToday: 0, sellerToday: 0, sellerMonth: 0 })));
        code = kind ? sendCapCode(ctx.channel, kind) : code;
        if (!granted) return nothing(0, code);
      }
    }
  } catch (error) {
    if (isMissing(error)) return nothing(amount, null);
    // Con topes no se envía a ciegas; sin topes un contador caído no frena el envío.
    if (hasCaps(caps)) throw error;
    console.error("Send counter failed:", error instanceof Error ? error.name : "unknown");
    return nothing(amount, null);
  }
  let settled = false;
  const reserved = granted;
  return {
    granted: reserved,
    code,
    async settle(completed) {
      if (settled) return;
      settled = true;
      const kept = Math.min(reserved, Math.max(0, Number.isFinite(completed) ? Math.trunc(completed) : 0));
      if (reserved - kept) await bump(key, -(reserved - kept)).catch((error) => { if (!isMissing(error)) console.error("Send counter refund failed:", error instanceof Error ? error.name : "unknown"); });
    },
  };
}

// ---------- Medidores (quien consulta, negocio activo) ----------

const emptyUsage = (): ChannelSendUsage => ({ business: { today: 0, cap: 0 }, own: null, seller: null });

/** "Enviado hoy" por cuenta y topes de quien consulta en el negocio. Cuatro lecturas como máximo, sin importar cuántos vendedores haya. */
export async function getSendUsage(ctx: { ownerId: string; actorId: string; businessId: string }, now: Date = new Date()): Promise<SendUsageView> {
  const view: SendUsageView = { email: emptyUsage(), whatsapp: emptyUsage() };
  if (!ID.test(ctx.businessId) || !ID.test(ctx.actorId)) return view;
  const day = buenosAiresDay(now);
  const seller = ctx.actorId !== ctx.ownerId;
  const businessAccount = `b:${ctx.businessId}`;
  try {
    const [caps, memberCaps, accountRows, ownRows] = await Promise.all([
      readBusinessCaps(ctx.businessId),
      seller ? readSellerCaps(ctx.businessId, ctx.actorId) : Promise.resolve(NO_MEMBER_CAPS),
      listRows(`account = ${quote(businessAccount)} && day = ${quote(day)}`),
      seller ? listRows(`business = ${quote(ctx.businessId)} && sender = ${quote(ctx.actorId)} && day >= ${quote(monthStartDay(day))}`) : Promise.resolve([] as CounterRow[]),
    ]);
    for (const channel of ["email", "whatsapp"] as const) {
      const mine = ownRows.filter((row) => row.channel === channel);
      const limits = memberCaps[limitChannelOf(channel)];
      view[channel] = {
        business: { today: sum(accountRows.filter((row) => row.channel === channel)), cap: caps[limitChannelOf(channel)] },
        own: seller ? { today: sum(mine.filter((row) => row.day === day && row.account === `u:${ctx.actorId}`)) } : null,
        seller: seller && (limits.daily > 0 || limits.monthly > 0) ? { today: sum(mine.filter((row) => row.day === day)), month: sum(mine), dailyCap: limits.daily, monthlyCap: limits.monthly } : null,
      };
    }
  } catch (error) {
    if (!isMissing(error)) console.error("Send usage read failed:", error instanceof Error ? error.name : "unknown");
  }
  return view;
}

// ---------- Configuración del dueño ----------

async function readBusinessCaps(businessId: string): Promise<Record<LimitChannel, number>> {
  const fields = LIMIT_CHANNELS.map(accountCapField);
  try {
    const row = await pocketBaseFetch<Record<string, unknown>>(`/api/collections/businesses/records/${encodeURIComponent(businessId)}?fields=${fields.join(",")}`);
    return { gmail: cleanCap(row.gmail_daily_cap), whatsapp: cleanCap(row.whatsapp_daily_cap) };
  } catch (error) {
    if (isMissing(error)) return { gmail: 0, whatsapp: 0 };
    throw error;
  }
}

export type SellerLimits = { id: string; userId: string; active: boolean; caps: MemberCaps; usage: Record<LimitChannel, { today: number; month: number }> };
export type SendLimitsOverview = { accounts: Record<LimitChannel, { dailyCap: number; sentToday: number }>; sellers: SellerLimits[] };

/** Vista del dueño: máximo diario y enviados hoy de cada cuenta del negocio, y por vendedor sus topes y uso (hoy y mes). */
export async function getSendLimitsOverview(businessId: string, now: Date = new Date()): Promise<SendLimitsOverview> {
  const day = buenosAiresDay(now);
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && role = "seller"`, fields: `id,user,active,${memberFields.join(",")}`, perPage: "200", skipTotal: "1" });
  const [caps, members, rows] = await Promise.all([
    readBusinessCaps(businessId),
    pocketBaseFetch<{ items: Record<string, unknown>[] }>(`/api/collections/business_members/records?${params}`).then((result) => result.items).catch((error) => { if (isMissing(error)) return []; throw error; }),
    listRows(`business = ${quote(businessId)} && day >= ${quote(monthStartDay(day))}`).catch((error) => { if (isMissing(error)) return [] as CounterRow[]; throw error; }),
  ]);
  const usageOf = (userId: string, channel: SendChannel) => {
    const mine = rows.filter((row) => row.sender === userId && row.channel === channel);
    return { today: sum(mine.filter((row) => row.day === day)), month: sum(mine) };
  };
  const accountToday = (channel: SendChannel) => sum(rows.filter((row) => row.account === `b:${businessId}` && row.channel === channel && row.day === day));
  return {
    accounts: { gmail: { dailyCap: caps.gmail, sentToday: accountToday("email") }, whatsapp: { dailyCap: caps.whatsapp, sentToday: accountToday("whatsapp") } },
    sellers: members.filter((row) => typeof row.id === "string" && typeof row.user === "string").map((row) => ({
      id: row.id as string,
      userId: row.user as string,
      active: row.active !== false,
      caps: memberCapsOf(row),
      usage: { gmail: usageOf(row.user as string, "email"), whatsapp: usageOf(row.user as string, "whatsapp") },
    })),
  };
}

export type WriteOutcome = { ok: true } | { ok: false; status: number; code: string };

/** Guarda los topes del dueño (el permiso lo verifica la ruta). Un vendedor solo se edita si su fila es de este negocio. */
export async function writeSendLimits(businessId: string, patch: SendLimitsPatch): Promise<WriteOutcome> {
  if (patch.member) {
    const params = new URLSearchParams({ filter: `id = ${quote(patch.member.id)} && business = ${quote(businessId)}`, fields: "id,role", perPage: "1", skipTotal: "1" });
    const row = (await pocketBaseFetch<{ items: { id: string; role?: unknown }[] }>(`/api/collections/business_members/records?${params}`)).items[0];
    if (!row) return { ok: false, status: 404, code: "not_found" };
    // Solo los vendedores tienen topes de envío: el dueño y los admin no.
    if (row.role !== "seller") return { ok: false, status: 403, code: "forbidden" };
    const data: Record<string, number> = {};
    for (const channel of LIMIT_CHANNELS) {
      const caps = patch.member.caps[channel];
      if (caps?.daily !== undefined) data[memberCapField(channel, "daily")] = caps.daily;
      if (caps?.monthly !== undefined) data[memberCapField(channel, "monthly")] = caps.monthly;
    }
    await pocketBaseFetch(`/api/collections/business_members/records/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify(data) });
  }
  if (patch.account) {
    const data: Record<string, number> = {};
    for (const channel of LIMIT_CHANNELS) if (patch.account[channel] !== undefined) data[accountCapField(channel)] = patch.account[channel] as number;
    await pocketBaseFetch(`/api/collections/businesses/records/${encodeURIComponent(businessId)}`, { method: "PATCH", body: JSON.stringify(data) });
  }
  return { ok: true };
}
