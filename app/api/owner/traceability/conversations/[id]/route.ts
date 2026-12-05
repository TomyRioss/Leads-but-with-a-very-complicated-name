import { NextResponse } from "next/server";
import { getOwnerSession } from "@/lib/server/owner";
import { errorTranslator } from "@/lib/server/locale";
import { getTraceConversation } from "@/lib/server/owner-traceability";
import { auditRead } from "../../../users/[id]/activity/shared";
import { errorResponse, isValidRecordId, pocketBaseNotReady } from "../../../_shared";

/**
 * GET → one Leadtita conversation (messages, tools, cards and their state) for the owner. Every successful read is
 * written to the audit log first (fail closed), like /api/owner/users/[id]/conversations/[conversationId]. Assistant
 * output derived from Google Drive content is withheld and signed card tokens are never returned.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const t = errorTranslator(request);
  const session = await getOwnerSession(request);
  if ("response" in session) return session.response;
  const notReady = pocketBaseNotReady(request);
  if (notReady) return notReady;
  const { id } = await params;
  if (!isValidRecordId(id)) return errorResponse(t("ownerInvalidData"), 400);

  try {
    const conversation = await getTraceConversation(id);
    if (!conversation) return errorResponse(t("generic"), 404);
    const stored = await auditRead(request, session.owner, { id: conversation.userId, email: conversation.userEmail }, "user.view_conversation", {
      conversationId: conversation.id, title: conversation.title, messages: conversation.messages.length, source: "traceability",
    });
    if (!stored) return errorResponse(t("ownerAuditNotReady"), 503);
    return NextResponse.json(conversation, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Owner traceability conversation failed:", error instanceof Error ? error.name : "unknown");
    return errorResponse(t("generic"), 502);
  }
}
