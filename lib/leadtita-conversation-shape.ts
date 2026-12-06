// Pure rules for stored Leadtita conversations (no I/O): shared by the server store, the route and the client cache.
export const MAX_STORED_MESSAGES = 1000;
export const MAX_TITLE_LENGTH = 200;
/** leadtita_conversations.messages json maxSize (bytes); see pb_migrations/1798300000_leadtita_conversations_messages_20mb.js. */
export const MAX_MESSAGES_BYTES = 20_000_000;
/** leadtita_conversations.extra json maxSize (bytes). */
export const MAX_EXTRA_BYTES = 500_000;
/** Largest gzip-compressed save body (bytes). Vercel rejects request bodies over 4.5 MB before the route runs. */
export const MAX_COMPRESSED_BODY_BYTES = 4_000_000;
const CLIENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type StoredServerConversation = { id: string; title: string; updatedAt: number; messages: unknown[]; extra?: unknown };

export class ConversationTooLargeError extends Error {
  constructor() {
    super("Conversation state is too large.");
    this.name = "ConversationTooLargeError";
  }
}

export const isClientId = (value: unknown): value is string => typeof value === "string" && CLIENT_ID.test(value);

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value ?? null), "utf8");

/**
 * Validates an incoming conversation: keeps the last 1000 messages and drops the oldest until they fit the 20 MB column.
 * The newest message is never dropped just for size. Returns null when the shape is wrong; throws ConversationTooLargeError
 * when the newest message alone exceeds the messages column or `extra` exceeds its 500 KB column.
 */
export function cleanConversation(input: unknown, now = Date.now()): StoredServerConversation | null {
  if (!input || typeof input !== "object") return null;
  const value = input as Record<string, unknown>;
  if (!isClientId(value.id) || !Array.isArray(value.messages)) return null;
  let messages = value.messages.slice(-MAX_STORED_MESSAGES);
  if (!messages.length) return null;
  // JSON array size = 2 brackets + item sizes + (n - 1) commas. Sizes are measured once per message.
  const sizes = messages.map(bytes);
  let total = 1 + sizes.reduce((sum, size) => sum + size + 1, 0);
  let first = 0;
  while (total > MAX_MESSAGES_BYTES && first < messages.length - 1) total -= sizes[first++] + 1;
  if (total > MAX_MESSAGES_BYTES) throw new ConversationTooLargeError();
  if (first) messages = messages.slice(first);
  const extra = value.extra && typeof value.extra === "object" && !Array.isArray(value.extra) ? value.extra : {};
  if (bytes(extra) > MAX_EXTRA_BYTES) throw new ConversationTooLargeError();
  const updatedAt = typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? Math.min(value.updatedAt, now) : now;
  const title = typeof value.title === "string" ? value.title.trim().slice(0, MAX_TITLE_LENGTH) : "";
  return { id: value.id, title, updatedAt, messages, extra };
}
