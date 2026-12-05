import { NextResponse } from "next/server";
import { getOwnerSession } from "@/lib/server/owner";
import { setOwnerSubscriptionDemo } from "@/lib/server/owner-actions";
import { errorResponse, isValidRecordId, pocketBaseNotReady, readJsonObject } from "../../../_shared";
import { errorTranslator } from "@/lib/server/locale";

/** Marks (isDemo: true) or unmarks a subscription as demo: demo subscriptions never count in MRR or revenue. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const t = errorTranslator(request);
  const session = await getOwnerSession(request);
  if ("response" in session) return session.response;
  const denied = pocketBaseNotReady(request);
  if (denied) return denied;
  const { id } = await context.params;
  if (!isValidRecordId(id)) return errorResponse(t("ownerSubscriptionNotFound"), 404);

  const body = await readJsonObject(request);
  if (!body) return errorResponse(t("ownerInvalidData"), 400);
  if (typeof body.isDemo !== "boolean") return errorResponse(t("ownerDemoInvalid"), 400);

  const result = await setOwnerSubscriptionDemo(request, session.owner, id, body.isDemo);
  return result.ok ? NextResponse.json(result.value) : errorResponse(t(result.error), result.status);
}
