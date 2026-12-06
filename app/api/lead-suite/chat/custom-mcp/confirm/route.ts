import { NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { isPocketBaseConfigured } from "@/lib/server/pocketbase";
import { isClientId, isConversationInactive, sameOrigin } from "@/lib/server/leadtita-conversations";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { confirmCustomMcpProposal } from "@/lib/server/mcp/custom-chat";
import { RECORD_ID } from "@/lib/server/mcp/custom-connections";
import { rateLimited } from "@/lib/server/rate-limit";

/** A remote tool call may take up to 180 s (TOOL_CALL_TOTAL_TIMEOUT_MS) plus connect and listing. */
export const maxDuration = 300;
const MAX_BODY_BYTES = 4_096;
/** Each confirmation runs a real remote operation: per user, per instance. */
const CONFIRM_RATE = { max: 20, windowMs: 60_000 } as const;

/**
 * User confirms one persisted proposal. No tool name, arguments or credential can be supplied here.
 * `auto: true` = the client runs it without a click: only if the server saved the proposal as auto_allowed, else 409 needs_confirmation.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !sameOrigin(request) || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "invalid_content_type" }, { status: 415, headers: { "Cache-Control": "no-store" } });
  }

  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try { session = await getCurrentUser(request); }
  catch { return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (!isPocketBaseConfigured()) return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (rateLimited(`custom-mcp-confirm:${session.user.id}`, CONFIRM_RATE.max, CONFIRM_RATE.windowMs)) {
    return withRefreshedSession(NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } }), session.token);
  }

  let body: { conversationId?: unknown; proposalId?: unknown; auto?: unknown };
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return NextResponse.json({ error: "invalid" }, { status: 413 });
    body = JSON.parse(raw);
  } catch { return NextResponse.json({ error: "invalid" }, { status: 400 }); }
  if (!isClientId(body?.conversationId) || typeof body.proposalId !== "string" || !RECORD_ID.test(body.proposalId) || (body.auto !== undefined && typeof body.auto !== "boolean")) {
    return NextResponse.json({ error: "invalid" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  try {
    if (await isConversationInactive(session.user.id, body.conversationId)) {
      return withRefreshedSession(NextResponse.json({ error: "conversation_inactive" }, { status: 410, headers: { "Cache-Control": "no-store" } }), session.token);
    }
    const scope = await resolveBusinessScope(session.user.id);
    if (scope.actorId !== session.user.id) {
      return withRefreshedSession(NextResponse.json({ error: "business_changed" }, { status: 409, headers: { "Cache-Control": "no-store" } }), session.token);
    }
    const result = await confirmCustomMcpProposal({ actorId: session.user.id, conversationId: body.conversationId, businessId: scope.businessId, proposalId: body.proposalId, scope, auto: body.auto === true }, request.signal);
    return withRefreshedSession(NextResponse.json({ result: result.text, isError: result.isError }, { headers: { "Cache-Control": "no-store" } }), session.token);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "unavailable";
    const status = code === "already_used" || code === "needs_confirmation" ? 409 : code === "invalid" ? 400 : code === "not_found" ? 404 : code === "expired" ? 410 : code === "disconnected" ? 409 : code === "forbidden" ? 403 : code === "unknown_outcome" ? 502 : code === "response_too_large" ? 413 : 503;
    return withRefreshedSession(NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } }), session.token);
  }
}
