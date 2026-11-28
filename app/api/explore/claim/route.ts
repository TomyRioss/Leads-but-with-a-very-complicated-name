import type { NextRequest } from "next/server";
import { EXPLORE_TOKEN_COOKIE } from "@/lib/explore/types";
import { claimRun } from "@/lib/server/explore/store";
import { json, withUser } from "@/lib/server/workspace/http";

/** POST /api/explore/claim: passes the browser's run to the signed-in account (business, leads, campaigns, proposals). Idempotent. */
export async function POST(request: NextRequest) {
  return withUser(request, "explore claim", async (user) => {
    const token = request.cookies.get(EXPLORE_TOKEN_COOKIE)?.value ?? "";
    if (!token || token.length > 200) return json({ error: "not_found" }, 404);
    // null = ya reclamada o sin nada para reclamar: el cliente sigue igual a la cuenta.
    await claimRun(token, user.id);
    return json({ ok: true });
  });
}
