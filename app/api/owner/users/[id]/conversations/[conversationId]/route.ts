import { NextResponse } from "next/server";
import { errorResponse, filterString, findUserSummary, isValidRecordId, listRecords } from "../../../../_shared";
import { toTranscript } from "@/lib/server/leadtita-transcript";
import { auditRead, clip, ownedBy, ownerReadContext } from "../../activity/shared";

// Full Leadtita transcript of one user conversation, for the owner. Every successful read is written to the audit log
// first (fail closed). Attachment contents (file text, CSV rows, Drive files) and conversation `extra` are never
// returned: only attachment metadata (name, kind, row count, source). Signed card tokens are dropped too.
// Google API Limited Use: an assistant reply produced from Google Drive content (a `drive_file` read in that turn, or
// the reply right after a user message with a Drive attachment) is withheld (`redacted: "drive"`).

type Row = { id: string; title?: string; messages?: unknown; message_count?: number; last_message_at?: string; created: string; is_active?: boolean };
const maxMessages = 200;

type Context = { params: Promise<{ id: string; conversationId: string }> };

export async function GET(request: Request, context: Context) {
  const { id, conversationId } = await context.params;
  const ready = await ownerReadContext(request, id);
  if ("response" in ready) return ready.response;
  const { owner, t } = ready;
  if (!isValidRecordId(conversationId)) return errorResponse(t("ownerInvalidData"), 404);

  try {
    const [user, result] = await Promise.all([
      findUserSummary(id),
      listRecords<Row>("leadtita_conversations", {
        perPage: 1, skipTotal: 1,
        filter: `id = ${filterString(conversationId)} && ${ownedBy(id)}`,
        fields: "id,title,messages,message_count,last_message_at,created,is_active",
      }),
    ]);
    const row = result.items[0];
    if (!user) return errorResponse(t("ownerUserNotFound"), 404);
    if (!row) return errorResponse(t("ownerInvalidData"), 404);

    const all = Array.isArray(row.messages) ? row.messages : [];
    const title = clip(row.title, 200);
    const stored = await auditRead(request, owner, user, "user.view_conversation", { conversationId: row.id, title, messages: all.length });
    if (!stored) return errorResponse(t("ownerAuditNotReady"), 503);

    return NextResponse.json({
      id: row.id,
      title,
      archived: row.is_active === false,
      created: row.created,
      lastMessageAt: row.last_message_at || row.created,
      messageCount: all.length,
      truncated: all.length > maxMessages,
      messages: toTranscript(all.slice(-maxMessages)),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Owner user conversation failed:", error instanceof Error ? error.name : "unknown");
    return errorResponse(t("ownerUserLoadFailed"), 502);
  }
}
