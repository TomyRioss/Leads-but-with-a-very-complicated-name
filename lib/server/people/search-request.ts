import { NextResponse } from "next/server";
import { CREDITS_PER_PERSON, type PeopleSearchResponse, parseCardKey } from "@/lib/people";
import type { AppUser } from "@/lib/server/auth";
import { aiRequestLimit } from "@/lib/server/ai-daily-limit";
import { apiResultFrom, type ApiResult } from "@/lib/server/api-result";
import { featurePricing } from "@/lib/server/campaigns";
import { CreditOperationBusyError, InsufficientCreditsError, MemberCapExceededError, reserveCreditAmount, settleCredits, type CreditContext } from "@/lib/server/credits";
import { getTranslator, type Locale } from "@/lib/server/locale";
import { PeopleSearchAbortedError, runPeopleSearch } from "@/lib/server/people/search";
import { isPocketBaseConfigured } from "@/lib/server/pocketbase";
import { uiError } from "@/lib/server/public-error";
import { scopeForBusiness } from "@/lib/server/teams/access";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { parsePeopleRequest, sensitiveSegmentResponse } from "@/app/api/people/_shared";

/** POST /api/people/search after auth: reserves credits, runs the search and charges only people delivered with contact. */
export async function runPeopleSearchRequest(user: Pick<AppUser, "id" | "role">, body: unknown, opts: { locale: Locale; signal?: AbortSignal; businessId?: string }): Promise<ApiResult> {
  const t = getTranslator(opts.locale, "Errors");

  if (!isPocketBaseConfigured()) return { status: 503, body: { error: uiError(t("pocketbaseNotConfigured"), t("generic")) } };
  // Scope del equipo: userId = dueño (paga y es dueño de los datos), actor = quien pide. `opts.businessId` (Leadtita) puede ser otro negocio al que el usuario tenga acceso.
  const scope = await (opts.businessId ? scopeForBusiness(user.id, opts.businessId) : resolveBusinessScope(user.id)).catch(() => undefined);
  if (scope === undefined) return { status: 503, body: { error: uiError(t("pocketbaseNotConfigured"), t("generic")) } };
  if (!scope) return { status: 404, body: { error: "not_found" } };
  const limited = await aiRequestLimit(user, t, { payerId: scope.userId });
  if (limited) return apiResultFrom(limited);

  const parsedRequest = parsePeopleRequest(body, opts.locale, t, true);
  if (parsedRequest instanceof NextResponse) return apiResultFrom(parsedRequest);
  const parsed = { ...parsedRequest, cardKey: parseCardKey((body as { cardKey?: unknown } | null)?.cardKey) };

  // Campaign discount read once: the same rate reserves and charges.
  const { cost } = await featurePricing("people_search", CREDITS_PER_PERSON);
  const reserved = cost(parsed.count);
  let reservation: Awaited<ReturnType<typeof reserveCreditAmount>> | null = null;
  try {
    const ctx: CreditContext | undefined = scope.businessId ? { businessId: scope.businessId, actorId: scope.actorId ?? user.id, monthlyCap: scope.monthlyCap, reason: "people_search" } : undefined;
    reservation = await reserveCreditAmount(scope.userId, reserved, ctx);
    const result = await runPeopleSearch(scope.userId, parsed, opts.signal, scope.businessId || undefined, scope.actorId ?? user.id);
    // Charge only people delivered with contact; the rest of the reservation goes back.
    const { charged, refund } = settleCredits(reserved, cost(result.leads.length));
    const credits = await reservation.settle(charged);
    logTeamActivity(scope, "people_search", { targetType: "lead_batch", targetId: result.batchId, credits: charged, meta: { delivered: result.leads.length, requested: parsed.count } });
    const response: PeopleSearchResponse & { credits: number; failedSources: string[] } = {
      batchId: result.batchId,
      plan: result.plan,
      delivered: result.leads.length,
      charged,
      refunded: refund,
      leads: result.leads,
      credits,
      failedSources: result.failedSources,
    };
    return { status: 200, body: { ...response }, refreshSession: true };
  } catch (error) {
    // Nothing delivered: release() below refunds the whole reservation exactly once.
    if (error instanceof InsufficientCreditsError) {
      return { status: 402, body: { error: t("insufficientCredits", { required: error.required, available: error.available }), credits: error.available, required: error.required } };
    }
    if (error instanceof CreditOperationBusyError) return { status: 409, body: { error: t("creditBusy") } };
    if (error instanceof MemberCapExceededError) return { status: 409, body: { error: "member_cap_exceeded", code: "member_cap_exceeded", cap: error.cap, spent: error.spent } };
    const sensitive = sensitiveSegmentResponse(error, t);
    if (sensitive) return apiResultFrom(sensitive, true);
    if (error instanceof PeopleSearchAbortedError) return { status: 499, body: { error: t("peopleSearchAborted") } };
    console.error("People search failed:", error instanceof Error ? error.message : "unknown");
    return { status: 502, body: { error: uiError(error instanceof Error ? error.message : t("peopleSearchFailed"), t("peopleSearchFailed")) } };
  } finally {
    // Unsettled at release = full refund; settled = only frees the lock (settle is idempotent, no double refund).
    if (reservation) await reservation.release().catch(() => undefined);
  }
}
