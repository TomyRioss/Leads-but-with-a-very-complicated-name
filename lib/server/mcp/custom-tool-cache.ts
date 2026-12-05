import { createHash } from "node:crypto";

// Remote tool listings per connection, in memory per instance. Credentials are re-checked on every turn;
// this only skips the network round trip (connect + tools/list) to the remote server.
const TTL_MS = 90_000;
const FAILURE_TTL_MS = 20_000;
const MAX_ENTRIES = 200;

type Entry = { key: string; expiresAt: number; value: unknown | null };
const entries = new Map<string, Entry>();

/** Key changes when the server URL or the token changes: a refreshed or replaced credential never reuses a stale listing. */
export function customMcpToolCacheKey(url: string, token?: string): string {
  return createHash("sha256").update(url).update("\0").update(token ?? "").digest("hex");
}

/** undefined = miss. null = the server failed recently (skip it for a short time). */
export function getCachedCustomMcpTools<T>(connectionId: string, key: string): T | null | undefined {
  const entry = entries.get(connectionId);
  if (!entry) return undefined;
  if (entry.key !== key || entry.expiresAt <= Date.now()) { entries.delete(connectionId); return undefined; }
  return entry.value as T | null;
}

/** value null records a failure with a shorter lifetime. */
export function setCachedCustomMcpTools(connectionId: string, key: string, value: unknown | null) {
  entries.delete(connectionId);
  entries.set(connectionId, { key, expiresAt: Date.now() + (value === null ? FAILURE_TTL_MS : TTL_MS), value });
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
}

/** Call when a connection is edited, re-authorized, disabled or deleted. */
export function invalidateCustomMcpToolCache(connectionId: string) {
  entries.delete(connectionId);
}
