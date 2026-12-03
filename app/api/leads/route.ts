import { connection, NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { isPocketBaseConfigured, pocketBaseFetch } from "@/lib/server/pocketbase";
import { uiError } from "@/lib/server/public-error";
import type { Lead } from "@/lib/types";
import { errorTranslator } from "@/lib/server/locale";
import { deleteBatchLeads, MAX_DELETE_LEADS, RECORD_ID } from "@/lib/server/leads";
import { withScope } from "@/lib/server/business-scope";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { logTeamActivity } from "@/lib/server/teams/activity";

export async function DELETE(request: Request) {
  const t = errorTranslator(request);
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToViewLeads") }, { status: 401 });
  if (!isPocketBaseConfigured()) {
    return NextResponse.json({ error: uiError(t("pocketbaseNotConfigured"), t("generic")) }, { status: 503 });
  }

  const body = await request.json().catch(() => null) as { batchId?: unknown; leadIds?: unknown } | null;
  const batchId = body?.batchId;
  const leadIds = Array.isArray(body?.leadIds) ? [...new Set(body.leadIds)] : null;
  if (
    typeof batchId !== "string" || !RECORD_ID.test(batchId) ||
    !leadIds || leadIds.length < 1 || leadIds.length > MAX_DELETE_LEADS ||
    !leadIds.every((id): id is string => typeof id === "string" && RECORD_ID.test(id))
  ) {
    return NextResponse.json({ error: t("invalidRequestBody") }, { status: 400 });
  }

  try {
    // Solo lotes del negocio activo: un lote de otro negocio de la misma cuenta responde 404.
    const scope = await resolveBusinessScope(session.user.id);
    const result = await deleteBatchLeads(scope, batchId, leadIds);
    if ("error" in result) return NextResponse.json({ error: t("batchNotFound") }, { status: 404 });
    if (result.deleted > 0) logTeamActivity(scope, "lead_update", { targetType: "batch", targetId: batchId, meta: { deleted: result.deleted } });
    return withRefreshedSession(NextResponse.json({ ...result, businessId: scope.businessId }), session.token);
  } catch (error) {
    console.error("PocketBase lead delete failed:", error);
    return NextResponse.json({ error: t("leadsLoadFailed") }, { status: 503 });
  }
}

export async function GET(request: Request) {
  const t = errorTranslator(request);
  await connection();
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToViewLeads") }, { status: 401 });
  if (!isPocketBaseConfigured()) {
    return NextResponse.json({ error: uiError(t("pocketbaseNotConfigured"), t("generic")) }, { status: 503 });
  }

  const batchId = new URL(request.url).searchParams.get("batchId");
  if (!batchId || !/^[a-zA-Z0-9]{15}$/.test(batchId)) {
    return NextResponse.json({ error: t("selectValidBatch") }, { status: 400 });
  }

  try {
    const scope = await resolveBusinessScope(session.user.id);
    const ownedBatch = await withScope(scope, (filters) => pocketBaseFetch<{ items: { id: string }[] }>(
      `/api/collections/lead_batches/records?perPage=1&skipTotal=1&fields=id&filter=${encodeURIComponent(`id = ${JSON.stringify(batchId)} && ${filters.batch}`)}`,
    ));
    if (!ownedBatch.items.length) return NextResponse.json({ error: t("batchNotFound") }, { status: 404 });

    const filter = encodeURIComponent(`batch = "${batchId}"`);
    const response = await pocketBaseFetch<{ items: Lead[] }>(
      `/api/collections/leads/records?perPage=150&sort=created_at&filter=${filter}`,
    );
    return withRefreshedSession(NextResponse.json({ businessId: scope.businessId, leads: response.items }), session.token);
  } catch (error) {
    console.error("PocketBase lead list failed:", error);
    return NextResponse.json({ error: t("leadsLoadFailed") }, { status: 503 });
  }
}
