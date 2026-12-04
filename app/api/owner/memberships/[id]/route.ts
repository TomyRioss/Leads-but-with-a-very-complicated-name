import { NextResponse } from "next/server";
import { editSchema } from "@/lib/membership";
import { errorTranslator } from "@/lib/server/locale";
import { editMembership } from "@/lib/server/membership";
import { errorResponse, isValidRecordId } from "../../_shared";
import { ownerWriteGuard, parseBody } from "../../_membership";

/** PATCH → edits credits/month, limits, renewal date or end date. Status changes (pause / cancel) use /api/owner/subscriptions/[id]. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const t = errorTranslator(request);
  const guard = await ownerWriteGuard(request);
  if ("response" in guard) return guard.response;
  const { id } = await context.params;
  if (!isValidRecordId(id)) return errorResponse(t("ownerSubscriptionNotFound"), 404);
  const parsed = await parseBody(request, editSchema);
  if ("response" in parsed) return parsed.response;
  const result = await editMembership(request, guard.owner, id, parsed.data);
  return result.ok ? NextResponse.json(result.value) : errorResponse(t(result.error), result.status);
}
