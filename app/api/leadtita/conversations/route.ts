import { MAX_COMPRESSED_BODY_BYTES, MAX_EXTRA_BYTES, MAX_MESSAGES_BYTES } from "@/lib/leadtita-conversation-shape";
import { BodyTooLargeError, readTextBody } from "@/lib/server/gzip-body";
import { ConversationTooLargeError, cleanConversation, conversationJson as json, deactivateConversations, listConversations, sameOrigin, sessionUserId, upsertConversation } from "@/lib/server/leadtita-conversations";

// Room for 20 MB of messages + 500 KB of card state + JSON envelope, measured after decompression. Vercel rejects request bodies over
// 4.5 MB before this runs, so the client sends big saves gzip-compressed (detected by magic bytes; plain JSON still works).
const MAX_BODY_BYTES = MAX_MESSAGES_BYTES + MAX_EXTRA_BYTES + 100_000;

/** Conversations of the session user, newest first, without messages. `?scope=staff` = the owner assistant's chats. */
export async function GET(request: Request) {
  const userId = await sessionUserId(request);
  if (typeof userId !== "string") return userId;
  try {
    const scope = new URL(request.url).searchParams.get("scope") === "staff" ? "staff" : "user";
    return json({ conversations: await listConversations(userId, scope) });
  } catch (error) {
    console.error("Leadtita conversations list failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "list_failed" }, 503);
  }
}

/** Upsert one conversation of the session user: { conversation: { id, title, updatedAt, messages, extra } }. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const userId = await sessionUserId(request);
  if (typeof userId !== "string") return userId;

  let conversation;
  try {
    const raw = await readTextBody(request, { maxRawBytes: MAX_BODY_BYTES, maxCompressedBytes: MAX_COMPRESSED_BODY_BYTES });
    conversation = cleanConversation((JSON.parse(raw) as { conversation?: unknown } | null)?.conversation);
  } catch (error) {
    if (error instanceof ConversationTooLargeError || error instanceof BodyTooLargeError) return json({ error: "too_large" }, 413);
    return json({ error: "invalid_body" }, 400);
  }
  if (!conversation) return json({ error: "invalid_body" }, 400);

  try {
    const saved = await upsertConversation(userId, conversation);
    if (!saved) return json({ error: "conversation_inactive" }, 410);
    return json({ ok: true, updatedAt: conversation.updatedAt, messageCount: conversation.messages.length });
  } catch (error) {
    console.error("Leadtita conversation save failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "save_failed" }, 503);
  }
}

/** Mark one or more conversations inactive while preserving their database records. */
export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const userId = await sessionUserId(request);
  if (typeof userId !== "string") return userId;
  let ids: string[];
  try {
    const body = await request.json() as { ids?: unknown };
    if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 30 || body.ids.some((id) => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id))) {
      return json({ error: "invalid_ids" }, 400);
    }
    ids = body.ids;
  } catch {
    return json({ error: "invalid_ids" }, 400);
  }
  try {
    await deactivateConversations(userId, ids);
    return json({ ok: true });
  } catch (error) {
    console.error("Leadtita conversation deactivation failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "deactivation_failed" }, 503);
  }
}
