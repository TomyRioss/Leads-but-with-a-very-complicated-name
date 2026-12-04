import { NextResponse } from "next/server";
import { EXPLORE_TOKEN_COOKIE } from "@/lib/explore/types";
import { guardStart, parseExploreInput } from "@/lib/server/explore/guard";
import { createRun } from "@/lib/server/explore/store";
import { getCurrentUser } from "@/lib/server/auth";
import { getBusinessQuota } from "@/lib/server/workspace/business-limit";

const COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

/** POST /api/explore/start {input}: public. With a session the run is linked to the account (per-account daily quota). Creates a run and sets its token cookie. */
export async function POST(request: Request) {
  let body: { input?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const input = parseExploreInput(body?.input);
  if (!input) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    // Sesión opcional: si la cuenta no responde, sigue como visitante.
    const session = await getCurrentUser(request).catch(() => null);
    const userId = session?.user.id ?? "";
    // Con sesión propia y en el tope de negocios del plan: no se gasta una corrida que no se podría reclamar (si la consulta falla, sigue; el claim lo impone).
    if (session && session.user.kind !== "member" && (await getBusinessQuota(userId).catch(() => null))?.canCreate === false) {
      return NextResponse.json({ error: "business_limit" }, { status: 403 });
    }
    const guard = await guardStart(request, userId);
    if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
    const { token } = await createRun(input, guard.ipHash, userId);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(EXPLORE_TOKEN_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: COOKIE_MAX_AGE });
    return response;
  } catch (error) {
    console.error("Explore start failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "start_failed" }, { status: 503 });
  }
}
