/**
 * Prompt-cache routing for the Leadtita chat (OpenRouter, DeepSeek implicit cache).
 *
 * OpenRouter keeps follow-up requests of a conversation on the provider whose cache is warm ("sticky routing"), but only
 * with default routing: `provider.sort`, `provider.order` and the :floor/:nitro suffixes bypass it. So the chat sends NO sort/order,
 * plus a stable `session_id` (the sticky key, max 256 chars) so every tool round and every turn of one conversation hits the same provider.
 */
const SESSION_ID_MAX = 256;

/** Stable sticky key for one conversation. Without a conversation OpenRouter falls back to hashing the opening messages. */
export function chatSessionId(conversationId?: string): string | undefined {
  if (!conversationId) return undefined;
  return `leadtita:${conversationId}`.slice(0, SESSION_ID_MAX);
}

/** Request fields for routing and cache stickiness. `provider` deliberately has no `sort` or `order`. */
export function chatCacheRouting(opts: { conversationId?: string; userId?: string }) {
  const sessionId = chatSessionId(opts.conversationId);
  return {
    provider: { require_parameters: true },
    ...(sessionId ? { session_id: sessionId } : {}),
    ...(opts.userId ? { user: opts.userId } : {}),
  };
}
