import { connection, NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { isPocketBaseConfigured, pocketBaseFetch } from "@/lib/server/pocketbase";
import { uiError } from "@/lib/server/public-error";
import type { LeadBatch } from "@/lib/types";
import { errorTranslator } from "@/lib/server/locale";
import { withScope } from "@/lib/server/business-scope";
import { resolveBusinessScope } from "@/lib/server/workspace/active";

const defaultPerPage = 20;

export async function GET(request: Request) {
  const t = errorTranslator(request);
  await connection();
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToHistory") }, { status: 401 });
  if (!isPocketBaseConfigured()) {
    return NextResponse.json({ error: uiError(t("pocketbaseNotConfigured"), t("generic")) }, { status: 503 });
  }

  const query = new URL(request.url).searchParams;
  const page = Number(query.get("page") || 1);
  const perPage = Number(query.get("perPage") || defaultPerPage);
  const kind = query.get("kind") || "business";
  if (kind !== "business" && kind !== "person" && kind !== "all") {
    return NextResponse.json({ error: t("invalidRequestBody") }, { status: 400 });
  }
  if (!Number.isInteger(page) || page < 1 || page > 100_000 || !Number.isInteger(perPage) || perPage < 1 || perPage > 100) {
    return NextResponse.json({ error: t("invalidPage") }, { status: 400 });
  }

  try {
    // kind: business (default; legacy batches have kind ""), person, or all. Fixed literals only; user and business ids come from the verified scope.
    const kindFilter = kind === "all" ? "" : kind === "person" ? ` && kind = "person"` : ` && (kind = "" || kind = "business")`;
    const scope = await resolveBusinessScope(session.user.id);
    const response = await withScope(scope, (filters) => pocketBaseFetch<{
      items: LeadBatch[];
      page: number;
      perPage: number;
      totalItems: number;
      totalPages: number;
    }>(
      `/api/collections/lead_batches/records?page=${page}&perPage=${perPage}&sort=-created_at&filter=${encodeURIComponent(`${filters.batch}${kindFilter}`)}`,
    ));
    return withRefreshedSession(NextResponse.json({
      businessId: scope.businessId,
      batches: response.items,
      page: response.page,
      perPage: response.perPage,
      totalItems: response.totalItems,
      totalPages: response.totalPages,
    }), session.token);
  } catch (error) {
    console.error("PocketBase batch list failed:", error);
    return NextResponse.json({ error: t("batchesLoadFailed") }, { status: 503 });
  }
}
