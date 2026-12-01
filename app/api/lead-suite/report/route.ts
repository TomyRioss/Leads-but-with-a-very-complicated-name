import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { getWeeklyView } from "@/lib/server/lead-suite-weekly-view";
import { PocketBaseRequestError } from "@/lib/server/pocketbase";
import { errorTranslator } from "@/lib/server/locale";
import { uiError } from "@/lib/server/public-error";

/** Tab "Reporte semanal": último reporte cerrado, distribución de rangos, predicción de la semana en curso y próximo envío. */
export async function GET(request: Request) {
  const t = errorTranslator(request);
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToContinue") }, { status: 401 });

  try {
    return NextResponse.json(await getWeeklyView(await resolveBusinessScope(session.user.id)), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const pb = error instanceof PocketBaseRequestError ? { status: error.status, operation: error.operation, detail: error.detail.slice(0, 500) } : null;
    const detail = pb ? `PocketBase ${pb.status}: ${pb.detail || (error as Error).message}` : error instanceof Error ? error.message : "unknown";
    console.error("Lead Suite weekly report view failed:", error instanceof Error ? error.name : "unknown", pb ?? "");
    return NextResponse.json({ error: uiError(detail, t("generic")) }, { status: 502 });
  }
}
