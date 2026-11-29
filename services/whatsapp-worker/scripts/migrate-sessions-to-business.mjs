// One-off migration: WhatsApp sessions keyed by leadta user id -> keyed by business id.
//
// RUN IT WITH THE WORKER STOPPED. It rewrites queue.json, and a running worker flushes its
// in-memory state on shutdown and would overwrite the result.
//
//   docker compose stop whatsapp-worker
//   docker compose run --rm --no-deps \
//     -e POCKETBASE_URL=... -e POCKETBASE_SUPERUSER_EMAIL=... -e POCKETBASE_SUPERUSER_PASSWORD=... \
//     whatsapp-worker node scripts/migrate-sessions-to-business.mjs --dry-run
//   (same command without --dry-run to apply), then: docker compose up -d
//
// Inputs: DATA_DIR (default /data). Business lookup from PocketBase (superuser env above), or
// `--map <file.json>` with { "<userId>": "<businessId>" } to skip PocketBase.
// Idempotent: a session dir whose name is already a business id is skipped.
// Target business = users.active_business when it exists and belongs to the user, else the
// user's oldest business (created asc), else skip with a warning (the user re-scans later).
import fs from 'node:fs';
import path from 'node:path';

const ID_RE = /^[a-zA-Z0-9]{15}$/;
const TIMEOUT_MS = 15_000;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const mapIdx = args.indexOf('--map');
const mapFile = mapIdx !== -1 ? args[mapIdx + 1] : null;
if (mapIdx !== -1 && !mapFile) fatal('--map needs a file path');

const dataDir = path.resolve(process.env.DATA_DIR || '/data');
const sessionsDir = path.join(dataDir, 'sessions');
const usersDir = path.join(dataDir, 'users');
const queueFile = path.join(dataDir, 'queue.json');

function fatal(msg) {
  console.error(`[migrate] fatal: ${msg}`);
  process.exit(1);
}

// "YYYY-MM" in the worker's time zone (same rule as src/queue.mjs thisMonth).
const thisMonth = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date()).slice(0, 7);

// ---- business resolver: --map file or PocketBase ----
async function makeResolver() {
  if (mapFile) {
    let map;
    try {
      map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
    } catch (err) {
      fatal(`cannot read map ${mapFile}: ${err.message}`);
    }
    if (!map || typeof map !== 'object' || Array.isArray(map)) fatal('map must be a JSON object { userId: businessId }');
    const businesses = new Set(Object.values(map));
    for (const b of businesses) if (!ID_RE.test(String(b))) fatal(`invalid business id in map: ${b}`);
    return {
      isBusiness: async (id) => businesses.has(id),
      businessFor: async (userId) => map[userId] ?? null,
    };
  }

  const base = (process.env.POCKETBASE_URL || '').replace(/\/+$/, '');
  const identity = process.env.POCKETBASE_SUPERUSER_EMAIL;
  const password = process.env.POCKETBASE_SUPERUSER_PASSWORD;
  if (!base || !identity || !password) {
    fatal('set POCKETBASE_URL, POCKETBASE_SUPERUSER_EMAIL and POCKETBASE_SUPERUSER_PASSWORD, or pass --map <file.json>');
  }
  const auth = await fetch(`${base}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identity, password }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const authBody = await auth.json().catch(() => ({}));
  if (!auth.ok || !authBody.token) fatal(`PocketBase superuser auth failed (http ${auth.status})`);
  const token = authBody.token;

  // null = not found (404); throws on any other error so a flaky network never looks like "missing".
  async function get(pathname) {
    const res = await fetch(`${base}${pathname}`, {
      headers: { authorization: token },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) { await res.arrayBuffer().catch(() => {}); return null; }
    if (!res.ok) throw new Error(`PocketBase GET ${pathname.split('?')[0]} -> http ${res.status}`);
    return res.json();
  }
  const getBusiness = (id) => get(`/api/collections/businesses/records/${id}`);

  return {
    isBusiness: async (id) => !!(await getBusiness(id)),
    async businessFor(userId) {
      const user = await get(`/api/collections/users/records/${userId}`);
      if (!user) return null;
      const active = user.active_business;
      if (active && ID_RE.test(active)) {
        const b = await getBusiness(active);
        if (b && b.user === userId) return b.id;
      }
      const filter = encodeURIComponent(`(user='${userId}')`);
      const list = await get(`/api/collections/businesses/records?filter=${filter}&sort=created&perPage=1`);
      return list?.items?.[0]?.id ?? null;
    },
  };
}

function readQueue() {
  try {
    return JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    fatal(`cannot read ${queueFile}: ${err.message}`);
  }
}

function writeQueue(data) {
  const tmp = `${queueFile}.migrate.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, queueFile);
}

async function main() {
  if (!fs.existsSync(dataDir)) fatal(`DATA_DIR not found: ${dataDir}`);
  const resolver = await makeResolver();
  const queue = readQueue();
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  queue.users = isObj(queue.users) ? queue.users : {};
  queue.owners = isObj(queue.owners) ? queue.owners : {};
  queue.accounts = isObj(queue.accounts) ? queue.accounts : {};

  let dirs = [];
  try {
    dirs = fs.readdirSync(sessionsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && ID_RE.test(d.name))
      .map((d) => d.name);
  } catch (err) {
    if (err.code !== 'ENOENT') fatal(`cannot list ${sessionsDir}: ${err.message}`);
  }

  const moved = [];
  const skipped = [];
  const warnings = [];
  const mo = thisMonth();
  let queueChanged = false;

  // Write once at the end; also after a mid-run error, so dirs already renamed keep their queue state.
  try {
    for (const id of dirs) {
      if (await resolver.isBusiness(id)) {
        skipped.push(`${id}: already a business id`);
        continue;
      }
      const userId = id;
      const businessId = await resolver.businessFor(userId);
      if (!businessId || !ID_RE.test(businessId)) {
        warnings.push(`${userId}: no business found; that user must re-scan the QR after creating a business`);
        continue;
      }
      const target = path.join(sessionsDir, businessId);
      if (fs.existsSync(target)) {
        warnings.push(`${userId}: target sessions/${businessId} already exists; skipped`);
        continue;
      }
      const fromContacts = path.join(usersDir, userId);
      const toContacts = path.join(usersDir, businessId);
      const moveContacts = fs.existsSync(fromContacts);
      if (moveContacts && fs.existsSync(toContacts)) {
        warnings.push(`${userId}: target users/${businessId} already exists; skipped`);
        continue;
      }

      moved.push(`${userId} -> ${businessId}${moveContacts ? ' (+contacts)' : ''}`);
      if (dryRun) continue;

      fs.renameSync(path.join(sessionsDir, userId), target);
      if (moveContacts) fs.renameSync(fromContacts, toContacts);

      const u = queue.users[userId];
      if (u) {
        queue.users[businessId] = u;
        delete queue.users[userId];
      }
      queue.owners[businessId] = userId;
      if (u && u.month === mo) {
        const legacy = Number(u.sentMonth) || 0;
        const acc = queue.accounts[userId];
        if (!acc || acc.month !== mo) queue.accounts[userId] = { month: mo, sentMonth: legacy };
        else acc.sentMonth = Math.max(Number(acc.sentMonth) || 0, legacy);
      }
      queueChanged = true;
    }

    // Legacy queue entries without a session dir (unlinked this month) still count toward their user's cap.
    if (!dryRun) {
      for (const [key, u] of Object.entries(queue.users)) {
        if (key in queue.owners || !u || u.month !== mo || !(Number(u.sentMonth) > 0)) continue;
        const acc = queue.accounts[key];
        if (acc && acc.month === mo && acc.sentMonth >= u.sentMonth) continue;
        queue.accounts[key] = { month: mo, sentMonth: Number(u.sentMonth) };
        queueChanged = true;
      }
    }
  } finally {
    // Pending callbacks keep their legacy `userId` field: the app still accepts it.
    if (queueChanged) writeQueue(queue);
  }

  console.log(`[migrate] ${dryRun ? 'DRY RUN, nothing changed. ' : ''}data dir: ${dataDir}`);
  console.log(`[migrate] moved (${moved.length}):`);
  for (const m of moved) console.log(`  ${m}`);
  console.log(`[migrate] skipped (${skipped.length}):`);
  for (const s of skipped) console.log(`  ${s}`);
  console.log(`[migrate] warnings (${warnings.length}):`);
  for (const w of warnings) console.log(`  ${w}`);
}

main().catch((err) => fatal(err?.message || String(err)));
