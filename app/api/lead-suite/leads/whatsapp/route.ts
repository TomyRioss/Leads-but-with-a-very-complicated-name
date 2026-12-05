import { NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { runBusinessSearch } from "@/lib/server/business-search";
import { errorTranslator, resolveLocale } from "@/lib/server/locale";
import { rateLimited } from "@/lib/server/rate-limit";
import { getWhatsAppCheckState, WhatsAppNotConnectedError, WhatsAppUnavailableError, type CheckVia } from "@/lib/server/whatsapp";
import { analyzeBatchWhatsApp, replaceNoWhatsApp } from "@/lib/server/whatsapp-check";
import { RECORD_ID } from "@/lib/server/leads";
import { getUserBatch } from "@/lib/server/lead-suite";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { contextOfScope, ownWhatsApp, resolveSendAccount } from "@/lib/server/teams/send-accounts";

export const maxDuration = 300;

/** POST { batchId, action: "check" | "replace" }: verify the batch's numbers on WhatsApp, or replace the ones without it for free. */
export async function POST(request: Request) {
  const startedAt = Date.now();
  const t = errorTranslator(request);
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToViewLeads") }, { status: 401 });

  const body = await request.json().catch(() => null) as { batchId?: unknown; action?: unknown } | null;
  if (typeof body?.batchId !== "string" || !RECORD_ID.test(body.batchId) || (body.action !== "check" && body.action !== "replace")) {
    return NextResponse.json({ error: t("invalidRequestBody") }, { status: 400 });
  }
  if (rateLimited(`wa-check:${session.user.id}`, 6, 60_000)) return NextResponse.json({ error: t("generic") }, { status: 429 });
  try {
    // Solo lotes del negocio activo: uno de otro negocio de la misma cuenta responde 404 (el resto del flujo valida por usuario).
    const scope = await resolveBusinessScope(session.user.id);
    if (!(await getUserBatch(scope, body.batchId))) return NextResponse.json({ error: t("batchNotFound") }, { status: 404 });
    // The staff session does the lookups; if it is down, the caller's own WhatsApp (same account rule as sends: business or the seller's own),
    // resolved only then. Without any, nothing runs (and a replacement never starts a paid-for search for nothing).
    let own: Promise<CheckVia | null> | undefined;
    const via = () => (own ??= resolveSendAccount("whatsapp", contextOfScope(scope)).then((account) => account ? { userId: account.userId, businessId: account.businessId, personal: ownWhatsApp(account) } : null));
    const state = await getWhatsAppCheckState(via);
    if (state === "not_connected") return NextResponse.json({ error: "whatsapp_not_connected" }, { status: 409 });
    if (state === "unavailable") return NextResponse.json({ error: "whatsapp_check_unavailable" }, { status: 503 });
    if (body.action === "check") {
      const result = await analyzeBatchWhatsApp(scope, body.batchId, via);
      if (!result) return NextResponse.json({ error: t("batchNotFound") }, { status: 404 });
      return withRefreshedSession(NextResponse.json({ businessId: scope.businessId, ...result }), session.token);
    }
    const result = await replaceNoWhatsApp(scope, body.batchId, (topUp) =>
      runBusinessSearch(session.user, { topUp }, { locale: resolveLocale(request), startedAt, waVia: via }));
    if ("error" in result) {
      if (result.error === "batch_not_found") return NextResponse.json({ error: t("batchNotFound") }, { status: 404 });
      if (result.error === "not_replaceable") return NextResponse.json({ error: "not_replaceable" }, { status: 400 });
      if (result.error === "replace_limit") return NextResponse.json({ error: "replace_limit" }, { status: 429 });
      return NextResponse.json(result.body, { status: result.status });
    }
    return withRefreshedSession(NextResponse.json({ businessId: scope.businessId, ...result }), session.token);
  } catch (error) {
    // The session dropped mid-run: same typed answers as the pre-check.
    if (error instanceof WhatsAppNotConnectedError) return NextResponse.json({ error: "whatsapp_not_connected" }, { status: 409 });
    if (error instanceof WhatsAppUnavailableError) {
      return NextResponse.json({ error: "whatsapp_check_unavailable" }, { status: 503 });
    }
    console.error("WhatsApp check failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: t("generic") }, { status: 502 });
  }
}
