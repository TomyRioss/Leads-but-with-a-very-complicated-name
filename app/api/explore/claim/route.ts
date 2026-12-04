import type { NextRequest } from "next/server";
import { EXPLORE_TOKEN_COOKIE } from "@/lib/explore/types";
import { claimRun, parseProposalEdits, type ClaimResult } from "@/lib/server/explore/store";
import { json, withUser } from "@/lib/server/workspace/http";

const STATUS: Record<ClaimResult, [number, string]> = {
  claimed: [200, ""],
  already: [200, ""],
  pending: [409, "not_ready"],
  foreign: [403, "foreign"],
  missing: [404, "not_found"],
  limit: [403, "business_limit"],
};

/**
 * POST /api/explore/claim {edits?: {leadId: body}}: passes the browser's run to the signed-in account (business, leads,
 * campaigns, proposals with the visitor's edits). Idempotent; on an already claimed run it only applies the edits.
 */
export async function POST(request: NextRequest) {
  return withUser(request, "explore claim", async (user) => {
    // Las cuentas member (invitadas a un equipo) no tienen negocios propios.
    if (user.kind === "member") return json({ error: "forbidden" }, 403);
    const token = request.cookies.get(EXPLORE_TOKEN_COOKIE)?.value ?? "";
    if (!token || token.length > 200) return json({ error: "not_found" }, 404);
    const body = (await request.json().catch(() => null)) as { edits?: unknown } | null;
    const [status, error] = STATUS[await claimRun(token, user.id, parseProposalEdits(body?.edits))];
    return status === 200 ? json({ ok: true }) : json({ error }, status);
  });
}
