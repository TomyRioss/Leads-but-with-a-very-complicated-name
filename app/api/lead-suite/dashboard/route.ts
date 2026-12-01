import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { getLatestWeeklyReport, getLeadSuiteMetrics, listRecentReplies } from "@/lib/server/lead-suite";
import { PocketBaseRequestError } from "@/lib/server/pocketbase";
import { errorTranslator } from "@/lib/server/locale";
import { uiError } from "@/lib/server/public-error";
import { resolveMetricsRange } from "@/lib/server/lead-suite-range";

export async function GET(request: Request) {
  const t = errorTranslator(request);
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToContinue") }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const range = resolveMetricsRange(params.get("from"), params.get("to"));
  if (!range) return NextResponse.json({ error: t("generic") }, { status: 400 });

  const userId = session.user.id;
  try {
    const [metrics, recent, latestReport] = await Promise.all([
      getLeadSuiteMetrics(userId, range),
      listRecentReplies(userId),
      getLatestWeeklyReport(userId),
    ]);
    // `recentContacts` = solo respuestas que cuentan (regla de 2 minutos en lib/lead-suite.ts).
    return NextResponse.json({ metrics, recentContacts: recent, latestReport }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    // status/detail de PocketBase (mensaje de validación, sin token ni datos del usuario) para diagnosticar colecciones o campos faltantes.
    const pb = error instanceof PocketBaseRequestError ? { status: error.status, operation: error.operation, detail: error.detail.slice(0, 500) } : null;
    const detail = pb ? `PocketBase ${pb.status}: ${pb.detail || (error as Error).message}` : error instanceof Error ? error.message : "unknown";
    console.error("Lead Suite dashboard failed:", error instanceof Error ? error.name : "unknown", pb ?? "");
    return NextResponse.json({ error: uiError(detail, t("generic")) }, { status: 502 });
  }
}
