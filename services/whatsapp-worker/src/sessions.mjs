// Baileys socket lifecycle per business (session key = leadta business id).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestWaWebVersion,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isLidUser,
  jidDecode,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  useMultiFileAuthState,
} from 'baileys';
import { config, logger, baileysLogger } from './config.mjs';
import { findLead, getReplyState, lastSentAt, setReplyState, dropContacts } from './store.mjs';
import { nextReplyState } from './replies.mjs';
import { emitCallback } from './callbacks.mjs';
import { pump, stats, dropQueue, setSessionProvider } from './queue.mjs';

const SESSIONS_DIR = path.join(config.dataDir, 'sessions');
const QR_WINDOW_MS = 3 * 60_000;
const MAX_BACKOFF_MS = 60_000;
const MAX_RECONNECT_ATTEMPTS = 7;
const VERSION_TTL_MS = 60 * 60_000;

// Baileys ships a pinned WhatsApp Web version; once WhatsApp retires it the socket closes with 405 before any QR.
// Use the live version (cached); if the lookup fails Baileys keeps its bundled default.
let waVersion = null;
let waVersionAt = 0;
async function currentWaVersion() {
  if (waVersion && Date.now() - waVersionAt < VERSION_TTL_MS) return waVersion;
  try {
    const latest = await fetchLatestWaWebVersion();
    if (latest.version) { waVersion = latest.version; waVersionAt = Date.now(); }
  } catch (err) {
    logger.warn({ err: err?.message }, 'could not fetch the latest WhatsApp Web version');
  }
  return waVersion ?? undefined;
}

// libsignal 6.0.0 writes the full Signal session object to stderr from this
// warning. That object contains key material, so keep the event but drop its
// arguments before they reach the worker logs.
const originalConsoleWarn = console.warn.bind(console);
console.warn = (...args) => {
  if (args[0] === 'Closing open session in favor of incoming prekey bundle') {
    logger.warn('replaced an old Signal session with a new prekey bundle');
    return;
  }
  originalConsoleWarn(...args);
};

/** businessId -> { sock, status, qr, phone, attempts, reconnectTimer, qrTimer, qrStartedAt, closing } */
const sessions = new Map();
let shuttingDown = false;

const authDir = (businessId) => path.join(SESSIONS_DIR, businessId);
const digitsOf = (jid) => (jid ? jidDecode(jid)?.user ?? null : null);

export function getSocket(businessId) {
  const s = sessions.get(businessId);
  return s && s.status === 'connected' ? s.sock : null;
}

setSessionProvider({ getSocket });

export function getState(businessId) {
  const s = sessions.get(businessId);
  return {
    status: s?.status ?? 'disconnected',
    qr: s?.status === 'qr' ? s.qr : null,
    phone: s?.phone ?? null,
    ...stats(businessId),
  };
}

export async function startSession(businessId) {
  const existing = sessions.get(businessId);
  if (existing && existing.status !== 'disconnected') return getState(businessId);
  const s = existing ?? { sock: null, status: 'connecting', qr: null, phone: null, attempts: 0 };
  s.status = 'connecting';
  s.closing = false;
  s.attempts = 0;
  s.qrStartedAt = null;
  sessions.set(businessId, s);
  try {
    await connect(businessId, s);
  } catch (err) {
    logger.error({ err, businessId }, 'failed to create socket');
    s.status = 'disconnected';
  }
  return getState(businessId);
}

async function connect(businessId, s) {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- Baileys API, not a React hook.
  const { state, saveCreds } = await useMultiFileAuthState(authDir(businessId));
  if (s.closing || shuttingDown) return;
  const log = baileysLogger.child({ businessId });
  const version = await currentWaVersion();
  if (s.closing || shuttingDown) return;
  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, log) },
    logger: log,
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  });
  s.sock = sock;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    if (s.sock !== sock) return; // stale socket
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      if (!s.qrStartedAt) {
        s.qrStartedAt = Date.now();
        s.qrTimer = setTimeout(() => void abortPairing(businessId, s, 'qr_timeout'), QR_WINDOW_MS);
      }
      s.status = 'qr';
      s.qr = qr;
    }

    if (connection === 'open') {
      clearTimeout(s.qrTimer);
      s.qrTimer = null;
      s.qrStartedAt = null;
      s.status = 'connected';
      s.qr = null;
      s.attempts = 0;
      const user = sock.user;
      s.phone = digitsOf(user?.phoneNumber) ?? (isLidUser(user?.id) ? null : digitsOf(user?.id));
      logger.info({ businessId }, 'session connected');
      pump(businessId);
    }

    if (connection === 'close') {
      s.qr = null;
      if (s.closing || shuttingDown) return;
      const code = lastDisconnect?.error?.output?.statusCode;
      const registered = !!state.creds.me?.id;
      const reason = Object.entries(DisconnectReason).find(([, value]) => value === code)?.[0] ?? 'unknown';
      logger.warn({ businessId, code, reason, registered }, 'connection closed');

      if (code === DisconnectReason.loggedOut) {
        void wipe(businessId, s);
        return;
      }
      const qrExpired = s.qrStartedAt && Date.now() - s.qrStartedAt >= QR_WINDOW_MS;
      if (!registered && (code === DisconnectReason.timedOut || qrExpired)) {
        void abortPairing(businessId, s, 'qr_expired');
        return;
      }
      if (code === DisconnectReason.connectionReplaced) {
        // Another client took over this session; reconnecting would fight it.
        s.status = 'disconnected';
        s.sock = null;
        return;
      }
      scheduleReconnect(businessId, s, code === DisconnectReason.restartRequired ? 0 : undefined);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      handleIncoming(businessId, sock, msg).catch((err) =>
        logger.warn({ businessId, err: err?.message }, 'incoming handler error'),
      );
    }
  });
}

function scheduleReconnect(businessId, s, forcedDelay) {
  if (s.attempts >= MAX_RECONNECT_ATTEMPTS) {
    clearTimeout(s.reconnectTimer);
    s.reconnectTimer = null;
    s.status = 'disconnected';
    s.qr = null;
    s.sock = null;
    logger.warn({ businessId, attempts: s.attempts }, 'reconnect limit reached; waiting for manual retry');
    return;
  }
  s.status = 'connecting';
  const delay = forcedDelay ?? Math.min(MAX_BACKOFF_MS, 1000 * 2 ** s.attempts);
  s.attempts += 1;
  clearTimeout(s.reconnectTimer);
  s.reconnectTimer = setTimeout(() => {
    s.reconnectTimer = null;
    if (s.closing || shuttingDown) return;
    connect(businessId, s).catch((err) => {
      logger.error({ err, businessId }, 'reconnect failed');
      scheduleReconnect(businessId, s);
    });
  }, delay);
}

const PAIRING_READY_MS = 12_000;
export class PairingError extends Error {
  constructor(status, error) {
    super(error);
    this.status = status;
  }
}

/** Linking by phone number: returns the 8-character code the user types in WhatsApp (Linked devices > Link with phone number).
 *  Starts the session when needed and waits for the socket to be ready (first `qr` event) before asking for the code. */
export async function requestPairing(businessId, phone) {
  await startSession(businessId);
  const s = sessions.get(businessId);
  const deadline = Date.now() + PAIRING_READY_MS;
  while (s && s.status !== 'qr' && s.status !== 'connected' && s.status !== 'disconnected' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!s || s.status === 'disconnected') throw new PairingError(502, 'connect_failed');
  if (s.status === 'connected') throw new PairingError(409, 'already_connected');
  if (s.status !== 'qr' || !s.sock) throw new PairingError(504, 'not_ready');
  try {
    const code = await s.sock.requestPairingCode(phone);
    return { code };
  } catch (err) {
    logger.warn({ businessId, err: err?.message }, 'pairing code request failed');
    throw new PairingError(502, 'pairing_failed');
  }
}

async function abortPairing(businessId, s, reason) {
  logger.info({ businessId, reason }, 'pairing aborted');
  await closeSocket(s, false);
  // Unregistered creds are useless and would re-trigger a QR on boot.
  await fsp.rm(authDir(businessId), { recursive: true, force: true }).catch(() => {});
  s.status = 'disconnected';
  s.qrStartedAt = null;
}

async function wipe(businessId, s) {
  logger.warn({ businessId }, 'session logged out, wiping auth');
  await closeSocket(s, false);
  await fsp.rm(authDir(businessId), { recursive: true, force: true }).catch(() => {});
  s.status = 'disconnected';
  s.phone = null;
}

async function closeSocket(s, logout) {
  s.closing = true;
  clearTimeout(s.qrTimer);
  clearTimeout(s.reconnectTimer);
  s.qrTimer = s.reconnectTimer = null;
  s.qr = null;
  const sock = s.sock;
  s.sock = null;
  if (!sock) return;
  try {
    if (logout) await sock.logout();
    else await sock.end(undefined);
  } catch {
    try { await sock.end(undefined); } catch { /* already closed */ }
  }
  sock.ev.removeAllListeners();
}

export async function deleteSession(businessId) {
  const s = sessions.get(businessId);
  if (s) {
    await closeSocket(s, s.status === 'connected');
    sessions.delete(businessId);
  }
  await fsp.rm(authDir(businessId), { recursive: true, force: true });
  dropQueue(businessId);
  await dropContacts(businessId);
  return { status: 'disconnected' };
}

function textOf(message) {
  const m = normalizeMessageContent(message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  );
}

async function handleIncoming(businessId, sock, msg) {
  const key = msg.key;
  if (!key || key.fromMe || !msg.message) return;
  const jid = key.remoteJid;
  if (!jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)) return;

  let phone = null;
  let lid = null;
  if (isLidUser(jid)) {
    lid = digitsOf(jid);
    const alt = key.remoteJidAlt || key.senderPn;
    phone = alt && !isLidUser(alt) ? digitsOf(alt) : null;
    if (!phone) {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID(jid).catch(() => null);
      if (pn) phone = digitsOf(pn);
    }
  } else {
    phone = digitsOf(jid);
    if (key.remoteJidAlt && isLidUser(key.remoteJidAlt)) lid = digitsOf(key.remoteJidAlt);
  }

  const leadId = findLead(businessId, { phone, lid });
  if (!leadId) return;
  const ts = Number(msg.messageTimestamp) || 0;
  const replyAt = ts ? ts * 1000 : Date.now();
  // A reply < 2 min after the send (bot) does not close the lead: the next human reply is still reported.
  const { emit, state } = nextReplyState(getReplyState(businessId, leadId), lastSentAt(businessId, leadId), replyAt);
  setReplyState(businessId, leadId, state);
  if (!emit) return;
  logger.info({ businessId, leadId, bot: state === 'bot' }, 'lead replied');
  emitCallback({
    type: 'replied',
    businessId,
    leadId,
    text: textOf(msg.message).slice(0, 500),
    at: new Date(replyAt).toISOString(),
  });
}

export async function restoreSessions() {
  let dirs = [];
  try {
    dirs = await fsp.readdir(SESSIONS_DIR, { withFileTypes: true });
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return 0;
  }
  const ids = dirs
    .filter((d) => d.isDirectory() && /^[a-zA-Z0-9]{15}$/.test(d.name))
    .map((d) => d.name)
    .filter((id) => fs.existsSync(path.join(authDir(id), 'creds.json')));
  // Stagger starts to avoid a CPU spike on a 1 vCPU host.
  ids.forEach((id, i) => {
    setTimeout(() => {
      if (!shuttingDown) void startSession(id);
    }, i * 2000);
  });
  return ids.length;
}

export async function shutdownSessions() {
  shuttingDown = true;
  await Promise.allSettled([...sessions.values()].map((s) => closeSocket(s, false)));
}
