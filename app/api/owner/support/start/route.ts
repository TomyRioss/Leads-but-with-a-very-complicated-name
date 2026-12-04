import { NextResponse } from "next/server";
import { errorTranslator } from "@/lib/server/locale";
import { getOwnerSession } from "@/lib/server/owner";
import { recordOwnerAction } from "@/lib/server/owner-audit";
import { isPocketBaseConfigured, pocketBaseFetch } from "@/lib/server/pocketbase";
import { rateLimited } from "@/lib/server/rate-limit";
import { sameOrigin } from "@/lib/server/leadtita-conversations";
import { enterSupportCookies, logSupport } from "@/lib/server/support-mode";
import { SUPPORT_MODE_SECONDS, checkSupportTarget } from "@/lib/support-mode";
import { errorResponse, findUserSummary, isValidRecordId, readJsonObject } from "../../_shared";

type ImpersonateResponse = { token: string; record: { id: string; email: string; name?: string } };

const START_RATE = { max: 10, windowMs: 10 * 60_000 } as const;

/**
 * Modo Apoyo: el owner entra a la cuenta de un usuario. La sesión se valida acá (nunca en el cliente). PocketBase emite un token
 * de impersonación no refrescable de SUPPORT_MODE_SECONDS; el token original del owner queda en una cookie httpOnly hasta salir.
 */
export async function POST(request: Request) {
  const t = errorTranslator(request);
  if (!sameOrigin(request)) return errorResponse(t("supportBlocked"), 403);
  const session = await getOwnerSession(request);
  if ("response" in session) return session.response;
  if (!isPocketBaseConfigured()) return errorResponse(t("ownerPocketbaseNotReady"), 503);
  if (rateLimited(`support-start:${session.owner.id}`, START_RATE.max, START_RATE.windowMs)) return errorResponse(t("authRateLimited"), 429);

  const body = await readJsonObject(request);
  const userId = typeof body?.userId === "string" ? body.userId : "";
  if (!isValidRecordId(userId)) return errorResponse(t("supportInvalidUser"), 400);

  try {
    const target = await findUserSummary(userId);
    if (!target) return errorResponse(t("ownerUserNotFound"), 404);
    if (checkSupportTarget(session.owner.id, target) !== "ok") return errorResponse(t("supportTargetNotAllowed"), 403);

    // Acceder a una cuenta ajena sin dejar registro no se permite: si la auditoría falla no se emite la sesión.
    const recorded = await recordOwnerAction(request, session.owner, {
      action: "support.start",
      targetType: "user",
      targetId: target.id,
      targetLabel: target.email,
      details: { durationSeconds: SUPPORT_MODE_SECONDS },
    });
    if (!recorded) return errorResponse(t("supportAuditFailed"), 503);

    const auth = await pocketBaseFetch<ImpersonateResponse>(`/api/collections/users/impersonate/${encodeURIComponent(target.id)}`, {
      method: "POST",
      body: JSON.stringify({ duration: SUPPORT_MODE_SECONDS }),
    });
    const response = NextResponse.json({ ok: true, user: { email: auth.record.email, name: auth.record.name || "" } });
    enterSupportCookies(response, auth.token, session.token);
    response.headers.set("Cache-Control", "no-store");
    logSupport("start", session.owner, { id: target.id, email: target.email });
    return response;
  } catch (error) {
    console.error("Leadta support mode start failed:", error instanceof Error ? error.name : "unknown error");
    return errorResponse(t("accountService"), 503);
  }
}
