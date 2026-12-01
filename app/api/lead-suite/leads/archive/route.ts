import { NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { parseArchiveIds } from "@/lib/lead-archive";
import { setLeadsArchived } from "@/lib/server/lead-suite";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { errorTranslator } from "@/lib/server/locale";
import { rateLimited } from "@/lib/server/rate-limit";

/** Archiva o desarchiva leads propios (uno o hasta MAX_ARCHIVE_IDS). Body: { leadIds: string[], archived: boolean }. */
export async function POST(request: Request) {
  const t = errorTranslator(request);
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToContinue") }, { status: 401 });

  let body: { leadIds?: unknown; archived?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: t("invalidRequestBody") }, { status: 400 });
  }
  const leadIds = parseArchiveIds(body?.leadIds);
  if (!leadIds || typeof body.archived !== "boolean") return NextResponse.json({ error: t("invalidRequestBody") }, { status: 400 });
  if (rateLimited(`lead-archive:${session.user.id}`, 30, 60_000)) return NextResponse.json({ error: t("generic") }, { status: 429 });

  try {
    // Solo leads del negocio activo: los ids de otro negocio se ignoran como cualquier id ajeno.
    const scope = await resolveBusinessScope(session.user.id);
    const ids = await setLeadsArchived(scope, leadIds, body.archived);
    return withRefreshedSession(NextResponse.json({ businessId: scope.businessId, archived: body.archived, ids }, { headers: { "Cache-Control": "no-store" } }), session.token);
  } catch (error) {
    console.error("Lead archive failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: t("generic") }, { status: 502 });
  }
}
