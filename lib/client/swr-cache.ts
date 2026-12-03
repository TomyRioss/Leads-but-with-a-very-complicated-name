// Caché cliente stale-while-revalidate (sin React, sin dependencias). La usa Lead Suite vía lib/client/use-swr.ts.
//
// Aislamiento: todo lo cacheado pertenece a UN usuario (`owner`, el id de /api/auth/me). Las claves llevan además el negocio activo
// (ver use-swr.ts). Cambiar de usuario, cerrar sesión o iniciar sesión vacía todo (memoria y sessionStorage).
// Sin dueño confirmado no se lee nada (no se muestran datos de otra cuenta antes de saber quién es). Una petición puede salir antes de
// conocerlo (en paralelo con /api/auth/me); su resultado solo se guarda cuando la sesión confirma el dueño.
//
// Persistencia opcional en sessionStorage (por pestaña, se borra al cerrarla): solo los datos; al recargar entran como "viejos"
// (at = 0): se muestran al instante y se revalidan siempre.

export type CacheEntry<T = unknown> = { data: T; at: number };
export type CacheMeta = { error: { message: string; status: number } | null; validating: boolean };

const STORE_PREFIX = "leadta:swr:";
const OWNER_KEY = `${STORE_PREFIX}owner`;
/** Una entrada más grande no se persiste (solo vive en memoria): cuida la cuota de sessionStorage. */
const MAX_PERSISTED_CHARS = 300_000;
const MAX_PERSISTED_ENTRIES = 40;
/** Tope en memoria (búsquedas y páginas distintas generan claves nuevas): al pasarlo se descarta lo menos usado. */
const MAX_MEMORY_ENTRIES = 120;

const EMPTY_META: CacheMeta = { error: null, validating: false };

let owner: string | null = null;
const mem = new Map<string, CacheEntry>();
const metas = new Map<string, CacheMeta>();
const inflight = new Map<string, { task: Promise<void>; startStale: number }>();
const listeners = new Set<() => void>();
// clearGen: borrar todo (logout/login/otro usuario): las respuestas en vuelo se descartan.
// staleGen: marcar viejo (mutación/cambio de negocio): las respuestas en vuelo se guardan pero ya como viejas.
let clearGen = 0;
let staleGen = 0;

// Los datos llevan el dueño en la clave; las peticiones en vuelo y sus estados son por clave (se vacían si cambia el usuario).
const full = (key: string) => `${owner}|${key}`;
const storage = (): Storage | null => {
  try { return typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { return null; }
};

function notify() {
  listeners.forEach((listener) => listener());
}

function purgeStorage() {
  const store = storage();
  if (!store) return;
  try {
    for (const key of Object.keys(store)) if (key.startsWith(STORE_PREFIX)) store.removeItem(key);
  } catch { /* storage bloqueado */ }
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getOwner() {
  return owner;
}

/**
 * Fija de quién es lo cacheado. `null` = sin sesión; otro usuario distinto del anterior = vaciar todo.
 * Con el mismo dueño que dejó la pestaña (recarga), los datos de sessionStorage quedan disponibles; con otro, se borran.
 */
export function setOwner(next: string | null) {
  if (next === owner) return;
  const previous = owner;
  owner = next;
  if (previous !== null) clearMemory();
  if (next === null) {
    purgeStorage();
  } else {
    const store = storage();
    try {
      if (store && store.getItem(OWNER_KEY) !== next) {
        purgeStorage();
        store.setItem(OWNER_KEY, next);
      }
    } catch { /* storage bloqueado */ }
  }
  notify();
}

function clearMemory() {
  mem.clear();
  metas.clear();
  inflight.clear();
  clearGen += 1;
}

/** Logout / login / cambio de cuenta: borra todo, incluido sessionStorage. El dueño queda desconocido hasta que la próxima sesión lo confirme. */
export function clearAll() {
  clearMemory();
  purgeStorage();
  owner = null;
  notify();
}

export function readEntry<T>(key: string): CacheEntry<T> | undefined {
  if (owner === null) return undefined;
  const id = full(key);
  const hit = mem.get(id);
  if (hit) return hit as CacheEntry<T>;
  const store = storage();
  if (!store) return undefined;
  try {
    const raw = store.getItem(STORE_PREFIX + id);
    if (!raw) return undefined;
    const entry: CacheEntry = { data: JSON.parse(raw), at: 0 };
    mem.set(id, entry);
    return entry as CacheEntry<T>;
  } catch {
    return undefined;
  }
}

function remember(id: string, entry: CacheEntry) {
  mem.delete(id); // reinserta al final: el más viejo en el Map es el menos usado
  mem.set(id, entry);
  if (mem.size > MAX_MEMORY_ENTRIES) mem.delete(mem.keys().next().value as string);
}

function persist(id: string, data: unknown) {
  const store = storage();
  if (!store) return;
  try {
    const raw = JSON.stringify(data);
    if (raw.length > MAX_PERSISTED_CHARS) { store.removeItem(STORE_PREFIX + id); return; }
    const mine = Object.keys(store).filter((key) => key.startsWith(STORE_PREFIX) && key !== OWNER_KEY && key !== STORE_PREFIX + id);
    // Tope simple: al pasar el máximo se descarta lo más viejo en orden de inserción del storage.
    for (const key of mine.slice(0, Math.max(0, mine.length - MAX_PERSISTED_ENTRIES + 1))) store.removeItem(key);
    store.setItem(STORE_PREFIX + id, raw);
  } catch { /* cuota llena o storage bloqueado: sigue en memoria */ }
}

/** Guarda un dato; `at` = 0 lo deja como viejo (se muestra y se revalida). */
export function writeEntry<T>(key: string, data: T, at: number = Date.now()) {
  if (owner === null) return;
  const id = full(key);
  remember(id, { data, at });
  persist(id, data);
  notify();
}

/** Cambia un dato cacheado sin tocar su antigüedad (actualizaciones optimistas). No hace nada si no hay entrada. */
export function mutateEntry<T>(key: string, update: (data: T) => T) {
  const current = readEntry<T>(key);
  if (!current) return;
  writeEntry(key, update(current.data), current.at);
}

/** Marca como viejas las entradas que cumplan `match` (todas por defecto): siguen visibles y se revalidan al mostrarse. */
export function markStale(match?: (key: string) => boolean) {
  staleGen += 1;
  const prefix = `${owner}|`;
  for (const [id, entry] of mem) {
    if (!id.startsWith(prefix) || entry.at === 0) continue;
    if (!match || match(id.slice(prefix.length))) mem.set(id, { data: entry.data, at: 0 });
  }
  notify();
}

export function getMeta(key: string): CacheMeta {
  return metas.get(key) ?? EMPTY_META;
}

function setMeta(id: string, patch: Partial<CacheMeta>) {
  const current = metas.get(id) ?? EMPTY_META;
  const next = { ...current, ...patch };
  if (next.error === current.error && next.validating === current.validating) return;
  if (!next.error && !next.validating) metas.delete(id);
  else metas.set(id, next);
}

export class FetchError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "FetchError";
    this.status = status;
  }
}

export function isInflight(key: string) {
  return inflight.has(key);
}

/** Espera la petición en vuelo de `key` (si hay una); nunca rechaza. */
export function waitInflight(key: string): Promise<void> {
  return inflight.get(key)?.task ?? Promise.resolve();
}

/** ¿Hay una petición en vuelo de `key` que no quedó vieja por una invalidación posterior a su salida? Solo esa se puede reutilizar. */
export function isAdoptable(key: string) {
  const running = inflight.get(key);
  return Boolean(running && running.startStale === staleGen);
}

/**
 * Pide `key` con `fetcher` y guarda el resultado en `keysFor(data)` (por defecto, solo `key`). Una sola petición por clave a la vez:
 * quien la pide mientras otra está en vuelo recibe esa misma. Un fallo no borra el dato viejo; queda en `getMeta(key).error`.
 */
export function revalidate<T>(
  key: string,
  fetcher: () => Promise<T>,
  keysFor: (data: T) => string[] = () => [key],
  /** Dueño confirmado por la sesión; se espera solo si la petición terminó antes de conocerlo. */
  resolveOwner: () => Promise<string | null> = () => Promise.resolve(null),
): Promise<void> {
  const running = inflight.get(key);
  if (running) return running.task;
  const startOwner = owner;
  const startClear = clearGen;
  const startStale = staleGen;
  const current = () => clearGen === startClear && (startOwner === null || owner === startOwner);
  setMeta(key, { error: null, validating: true });
  notify();
  const task = (async () => {
    try {
      const data = await fetcher();
      if (owner === null) await resolveOwner().catch(() => null);
      if (!current() || owner === null) return;
      const at = staleGen === startStale ? Date.now() : 0;
      for (const target of keysFor(data)) {
        const targetId = full(target);
        remember(targetId, { data, at });
        persist(targetId, data);
      }
    } catch (error) {
      if (!current()) return;
      setMeta(key, { error: { message: error instanceof Error ? error.message : "error", status: error instanceof FetchError ? error.status : 0 } });
    } finally {
      if (current()) {
        inflight.delete(key);
        setMeta(key, { validating: false });
        notify();
      }
    }
  })();
  inflight.set(key, { task, startStale });
  return task;
}

/** Solo para pruebas: estado interno vacío. */
export function resetForTests() {
  owner = null;
  mem.clear();
  metas.clear();
  inflight.clear();
  listeners.clear();
  clearGen = 0;
  staleGen = 0;
}
