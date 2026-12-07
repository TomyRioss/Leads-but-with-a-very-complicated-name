// Per-business FIFO outbound queue with random spacing. The monthly limit counts per owner account
// (the leadta user who owns the business), shared across that owner's businesses.
import { config, logger } from './config.mjs';
import { state, saveState, rememberContact } from './store.mjs';
import { emitCallback } from './callbacks.mjs';
import { monthlyRoom } from './limits.mjs';

const MAX_SENT_REFS = 2000;
const MAX_SEND_ATTEMPTS = 3;
const MAX_TRANSIENT_SEND_ATTEMPTS = 10;
const RETRY_DELAY_MS = 60_000;

const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const timeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: config.timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** "YYYY-MM" in config.timeZone: the monthly quota rolls over at local midnight of the 1st. */
export const thisMonth = (now = Date.now()) => dayFmt.format(new Date(now)).slice(0, 7);

/**
 * ms until the 1st of next month, local midnight in config.timeZone (+1 s margin).
 * ponytail: walks local days with timeFmt/dayFmt; fine for a fixed-offset zone like Buenos Aires.
 */
export function msUntilNextMonth(now = Date.now()) {
  const [h, m, s] = timeFmt.format(new Date(now)).split(':').map(Number);
  const msToMidnight = 86_400_000 - (((h * 60 + m) * 60 + s) * 1000 + (now % 1000));
  const [y, mo, d] = dayFmt.format(new Date(now)).split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return msToMidnight + (daysInMonth - d) * 86_400_000 + 1000;
}

const randomDelay = () =>
  config.minDelayMs + Math.floor(Math.random() * (config.maxDelayMs - config.minDelayMs + 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let sessions = null; // { getSocket(businessId) -> sock|null } injected to avoid an import cycle
export const setSessionProvider = (p) => { sessions = p; };

const timers = new Map(); // businessId -> Timeout
const busy = new Set();
let stopped = false;

/** Owner account of a session; legacy sessions without an owner count on their own key. */
export const accountOf = (businessId) => state.owners[businessId] ?? businessId;

export function bindOwner(businessId, ownerId) {
  if (state.owners[businessId] === ownerId) return;
  state.owners[businessId] = ownerId;
  saveState();
}

export function userState(businessId) {
  let u = state.users[businessId];
  if (!u) {
    u = state.users[businessId] = { queue: [], sentRefs: [], nextAt: 0 };
  }
  // State saved before the monthly quota had a daily counter: today's sends count toward this month.
  // The legacy month/sentMonth fields only seed the owner account (accountState).
  if (u.month === undefined && 'day' in u) {
    u.month = thisMonth();
    u.sentMonth = typeof u.day === 'string' && u.day.startsWith(u.month) ? u.sentToday || 0 : 0;
    delete u.day;
    delete u.sentToday;
  }
  return u;
}

/** Monthly counter of the session's owner account, with month rollover. `limit` = plan cap sent by the app (see limits.mjs); never fixed here. */
function accountState(businessId) {
  const id = accountOf(businessId);
  const mo = thisMonth();
  let a = state.accounts[id];
  if (!a) {
    // In-place upgrade: the session's legacy counter for this month seeds the account, so the cap is not reset.
    const u = state.users[businessId] ? userState(businessId) : null;
    a = state.accounts[id] = { month: mo, sentMonth: u?.month === mo ? u.sentMonth || 0 : 0 };
  }
  if (a.month !== mo) { a.month = mo; a.sentMonth = 0; }
  return a;
}

/** The account's monthly cap as last reported by the app; null = unknown (nothing is sent until the app reports it). */
export function accountLimit(businessId) {
  const limit = accountState(businessId).limit;
  return Number.isInteger(limit) && limit >= 0 ? limit : null;
}

/** Stores the cap the app reported for the session's owner account and wakes every queue of that account (the cap may have grown). */
export function setAccountLimit(businessId, limit) {
  const account = accountState(businessId);
  if (account.limit === limit) return;
  account.limit = limit;
  saveState();
  const owner = accountOf(businessId);
  for (const id of Object.keys(state.users)) {
    if (accountOf(id) !== owner) continue;
    clearTimer(id);
    pump(id);
  }
}

export function stats(businessId) {
  const account = accountOf(businessId);
  const known = state.accounts[account] || state.users[businessId];
  let queued = 0;
  for (const [id, u] of Object.entries(state.users)) {
    if (accountOf(id) === account) queued += u.queue.length;
  }
  return { sentThisMonth: known ? accountState(businessId).sentMonth : 0, monthlyLimit: known ? accountLimit(businessId) ?? 0 : 0, queued };
}

export function isKnownRef(businessId, ref) {
  const u = state.users[businessId];
  if (!u) return false;
  return u.queue.some((q) => q.ref === ref) || u.sentRefs.includes(ref);
}

export function messageStatus(businessId, ref) {
  const u = state.users[businessId];
  if (!u) return "unknown";
  if (u.queue.some((item) => item.ref === ref)) return "queued";
  if (u.failedRefs?.includes(ref)) return "failed";
  if (u.sentRefs.includes(ref)) return "sent";
  return "unknown";
}

/** Estimated seconds until the item at queue index `idx` is sent. */
function etaFor(businessId, u, idx) {
  const now = Date.now();
  const avg = (config.minDelayMs + config.maxDelayMs) / 2;
  const remaining = monthlyRoom(accountLimit(businessId), accountState(businessId).sentMonth);
  let ms;
  if (idx < remaining) {
    ms = Math.max(0, u.nextAt - now) + idx * avg;
  } else {
    // Over the monthly cap: waits for next month (the app blocks this before queueing; kept as a safety net).
    ms = msUntilNextMonth(now) + (idx - remaining) * avg;
  }
  return Math.round(ms / 1000);
}

export function enqueue(businessId, items) {
  const u = userState(businessId);
  for (const it of items) u.queue.push({ ...it, attempts: 0, queuedAt: Date.now() });
  saveState();
  const eta = u.queue.length ? etaFor(businessId, u, u.queue.length - 1) : 0;
  pump(businessId);
  return eta;
}

export function dropQueue(businessId) {
  const u = state.users[businessId];
  clearTimer(businessId);
  if (u) { u.queue = []; saveState(); }
}

function clearTimer(businessId) {
  const t = timers.get(businessId);
  if (t) { clearTimeout(t); timers.delete(businessId); }
}

function wakeIn(businessId, ms) {
  clearTimer(businessId);
  const t = setTimeout(() => { timers.delete(businessId); pump(businessId); }, Math.max(0, ms));
  timers.set(businessId, t);
}

function isConnectionError(err) {
  const code = err?.output?.statusCode;
  const msg = String(err?.message || '');
  return code === 428 || code === 408 || /connection (closed|lost)|timed out|not open/i.test(msg);
}

export function pump(businessId) {
  if (stopped || busy.has(businessId) || timers.has(businessId)) return;
  const u = state.users[businessId];
  if (!u || !u.queue.length) return;
  const sock = sessions?.getSocket(businessId);
  if (!sock) return; // waits until session connects (sessions calls pump on open)
  const limit = accountLimit(businessId);
  if (limit === null) return; // cap unknown: waits for the app to report it (setAccountLimit pumps again)
  if (monthlyRoom(limit, accountState(businessId).sentMonth) === 0) return wakeIn(businessId, Math.min(msUntilNextMonth(), 2_147_000_000));
  const wait = u.nextAt - Date.now();
  if (wait > 0) return wakeIn(businessId, wait);
  busy.add(businessId);
  sendHead(businessId, u, sock)
    .catch((err) => logger.error({ err, businessId }, 'queue send loop error'))
    .finally(() => {
      busy.delete(businessId);
      pump(businessId);
    });
}

async function sendHead(businessId, u, sock) {
  const item = u.queue[0];
  try {
    await sock.sendPresenceUpdate('composing', item.jid).catch(() => {});
    await sleep(1500 + Math.floor(Math.random() * 2500));
    await sock.sendPresenceUpdate('paused', item.jid).catch(() => {});
    if (stopped) return;
    await sock.sendMessage(item.jid, { text: item.text });
  } catch (err) {
    item.attempts += 1;
    const transient = isConnectionError(err);
    logger.warn({ businessId, ref: item.ref, attempts: item.attempts, transient, err: err?.message }, 'send failed');
    const maxAttempts = transient ? MAX_TRANSIENT_SEND_ATTEMPTS : MAX_SEND_ATTEMPTS;
    if (item.attempts >= maxAttempts) {
      u.queue.shift();
      pushRef(u, "failedRefs", item.ref);
      emitCallback({
        type: 'failed', businessId, leadId: item.leadId, ref: item.ref,
        reason: String(err?.message || (transient ? 'connection_unavailable' : 'send_failed')).slice(0, 200), at: new Date().toISOString(),
      });
    }
    u.nextAt = Date.now() + RETRY_DELAY_MS;
    saveState();
    return;
  }

  const sentAt = Date.now();
  u.queue.shift();
  pushRef(u, "sentRefs", item.ref);
  accountState(businessId).sentMonth += 1;
  u.nextAt = Date.now() + randomDelay();
  saveState();

  let lid = null;
  try {
    const l = await sock.signalRepository?.lidMapping?.getLIDForPN(item.jid);
    if (l) lid = l.split('@')[0].split(':')[0];
  } catch { /* optional */ }
  const jidDigits = item.jid.split('@')[0].split(':')[0];
  rememberContact(businessId, { leadId: item.leadId, phones: [...new Set([item.phone, jidDigits])], lid, sentAt });

  logger.info({ businessId, ref: item.ref }, 'message sent');
  emitCallback({ type: 'sent', businessId, leadId: item.leadId, ref: item.ref, text: item.text, at: new Date(sentAt).toISOString() });
}

function pushRef(u, key, ref) {
  u[key] ??= [];
  u[key].push(ref);
  if (u[key].length > MAX_SENT_REFS) u[key].splice(0, u[key].length - MAX_SENT_REFS);
}

export function pumpAll() {
  for (const businessId of Object.keys(state.users)) pump(businessId);
}

export function stopQueue() {
  stopped = true;
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
}
