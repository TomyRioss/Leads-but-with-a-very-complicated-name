// JSON persistence with atomic writes (temp file + rename).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config, logger } from './config.mjs';

const QUEUE_FILE = path.join(config.dataDir, 'queue.json');
const SAVE_DEBOUNCE_MS = 250;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') logger.error({ err, file }, 'failed to read json, using empty state');
    return fallback;
  }
}

function writeJsonSync(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

async function writeJson(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, file);
}

/** Debounced atomic writer for one file. */
function makeWriter(file, getData) {
  let timer = null;
  let writing = null;
  let dirty = false;
  const run = async () => {
    timer = null;
    if (writing) { dirty = true; return; }
    dirty = false;
    writing = writeJson(file, getData())
      .catch((err) => logger.error({ err, file }, 'failed to persist json'))
      .finally(() => {
        writing = null;
        if (dirty) schedule();
      });
  };
  const schedule = () => { if (!timer) timer = setTimeout(run, SAVE_DEBOUNCE_MS); };
  const flushSync = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    writeJsonSync(file, getData());
  };
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } dirty = false; };
  return { schedule, flushSync, cancel, isPending: () => !!timer || dirty };
}

/**
 * state = {
 *   // Keyed by business id (the session key); the name `users` is kept so older queue.json files still load.
 *   // month/sentMonth here are legacy (per-session counter) and only seed `accounts` on upgrade.
 *   users: { [businessId]: { queue: Item[], sentRefs: string[], failedRefs?: string[], nextAt: number, month?: string, sentMonth?: number } },
 *   owners: { [businessId]: ownerId },                       // leadta user who owns the business
 *   accounts: { [ownerId]: { month: string, sentMonth: number, limit?: number } }, // monthly counter, shared across the owner's businesses; limit = plan cap last reported by the app
 *   callbacks: { id, payload, attempts, nextAt }[]
 * }
 */
const loaded = readJson(QUEUE_FILE, {});
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const state = {
  users: isObj(loaded.users) ? loaded.users : {},
  owners: isObj(loaded.owners) ? loaded.owners : {},
  accounts: isObj(loaded.accounts) ? loaded.accounts : {},
  callbacks: Array.isArray(loaded.callbacks) ? loaded.callbacks : [],
};

const queueWriter = makeWriter(QUEUE_FILE, () => state);
export const saveState = () => queueWriter.schedule();

// ---- per-business contacts: DATA_DIR/users/<businessId>/contacts.json ----
// { phones: { [digits]: leadId }, lids: { [lidUser]: leadId }, replied: { [leadId]: true | 'bot' }, sentAt: { [leadId]: ms } }
// replied: true = human reply reported (final); 'bot' = only an auto-reply reported so far (see replies.mjs).
const MAX_CONTACTS = 5000;
const contactsCache = new Map(); // businessId -> { data, writer }

function contactsFile(businessId) {
  return path.join(config.dataDir, 'users', businessId, 'contacts.json');
}

function contactsEntry(businessId) {
  let entry = contactsCache.get(businessId);
  if (!entry) {
    const raw = readJson(contactsFile(businessId), {});
    const data = { phones: raw.phones || {}, lids: raw.lids || {}, replied: raw.replied || {}, sentAt: raw.sentAt || {} };
    entry = { data, writer: makeWriter(contactsFile(businessId), () => data) };
    contactsCache.set(businessId, entry);
  }
  return entry;
}

function trim(obj) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length - MAX_CONTACTS; i++) delete obj[keys[i]];
}

export function rememberContact(businessId, { leadId, phones, lid, sentAt }) {
  const { data, writer } = contactsEntry(businessId);
  if (sentAt) {
    delete data.sentAt[leadId];
    data.sentAt[leadId] = sentAt;
    trim(data.sentAt);
    // New send (follow-up): restart the bot/human cycle so the replies to it are reported.
    delete data.replied[leadId];
  }
  for (const p of phones) {
    delete data.phones[p]; // re-insert to keep recency order
    data.phones[p] = leadId;
  }
  if (lid) { delete data.lids[lid]; data.lids[lid] = leadId; }
  trim(data.phones);
  trim(data.lids);
  writer.schedule();
}

export function findLead(businessId, { phone, lid }) {
  const { data } = contactsEntry(businessId);
  return (phone && data.phones[phone]) || (lid && data.lids[lid]) || null;
}

export function getReplyState(businessId, leadId) {
  return contactsEntry(businessId).data.replied[leadId];
}

export function lastSentAt(businessId, leadId) {
  return contactsEntry(businessId).data.sentAt[leadId];
}

export function setReplyState(businessId, leadId, value) {
  const { data, writer } = contactsEntry(businessId);
  if (data.replied[leadId] === value) return;
  data.replied[leadId] = value;
  trim(data.replied);
  writer.schedule();
}

export async function dropContacts(businessId) {
  const entry = contactsCache.get(businessId);
  contactsCache.delete(businessId);
  if (entry) entry.writer.cancel();
  await fsp.rm(path.join(config.dataDir, 'users', businessId), { recursive: true, force: true });
}

export function flushAllSync() {
  queueWriter.flushSync();
  for (const { writer } of contactsCache.values()) {
    if (writer.isPending()) writer.flushSync();
  }
}
