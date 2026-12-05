import { connection, NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { isPocketBaseConfigured } from "@/lib/server/pocketbase";
import { uiError } from "@/lib/server/public-error";
import { errorTranslator } from "@/lib/server/locale";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { exportErrorResponse, resolveExport } from "@/lib/server/export-rows";
import { buildLeadsXlsx } from "@/lib/server/export-xlsx";
import { logTeamActivity } from "@/lib/server/teams/activity";

export async function GET(request: Request) {
  const t = errorTranslator(request);
  await connection();
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToDownload") }, { status: 401 });
  if (!isPocketBaseConfigured()) {
    return NextResponse.json({ error: uiError(t("pocketbaseNotConfigured"), t("generic")) }, { status: 503 });
  }

  try {
    // El scope del miembro filtra las filas (un vendedor exporta solo los lotes que creó).
    const scope = await resolveBusinessScope(session.user.id);
    const result = await resolveExport(request, scope);
    if ("error" in result) return exportErrorResponse(t, result.error);
    logTeamActivity(scope, "export_xlsx", { targetType: "export", targetId: new URL(request.url).searchParams.get("batchId") ?? "", meta: { rows: result.table.rows.length } });
    const workbook = await buildLeadsXlsx(result.table);

    return withRefreshedSession(new NextResponse(new Uint8Array(workbook), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${result.baseName}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    }), session.token);
  } catch (error) {
    console.error("XLSX export failed:", error);
    return NextResponse.json({ error: t("xlsxFailed") }, { status: 503 });
  }
}
