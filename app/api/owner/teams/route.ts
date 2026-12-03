import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/server/owner";
import { errorTranslator } from "@/lib/server/locale";
import { isTeamRange, loadTeamsOverview } from "@/lib/server/owner-teams";
import { errorResponse, pocketBaseNotReady } from "../_shared";

/** GET ?range=7|30|90 → KPIs, ranking de vendedores, tabla por negocio y alertas de equipos (solo owner). */
export async function GET(request: Request) {
  const t = errorTranslator(request);
  const denied = (await requireOwner(request)) ?? pocketBaseNotReady(request);
  if (denied) return denied;

  const range = Number.parseInt(new URL(request.url).searchParams.get("range") ?? "30", 10);
  if (!isTeamRange(range)) return errorResponse(t("ownerInvalidData"), 400);

  try {
    return NextResponse.json(await loadTeamsOverview(range), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Owner teams failed:", error instanceof Error ? error.name : "unknown");
    return errorResponse(t("ownerMetricsFailed"), 502);
  }
}
