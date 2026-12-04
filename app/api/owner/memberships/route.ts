import { NextResponse } from "next/server";
import { assignSchema } from "@/lib/membership";
import { errorTranslator } from "@/lib/server/locale";
import { requireOwner } from "@/lib/server/owner";
import { assignMembership, getMembership, listTemplates } from "@/lib/server/membership";
import { errorResponse, isValidRecordId, pocketBaseNotReady } from "../_shared";
import { ownerWriteGuard, parseBody } from "../_membership";

/** Where Mercado Pago sends the payer back (it appends ?preapproval_id=…). Same rule as /api/subscriptions. */
const backUrl = (request: Request) =>
  new URL("/api/subscriptions/confirm", process.env.APP_URL?.trim() || (process.env.VERCEL ? "https://leadta.app" : new URL(request.url).origin)).toString();

/** GET ?userId= → the user's current membership (live or waiting for the MP checkout) and the plan templates. */
export async function GET(request: Request) {
  const t = errorTranslator(request);
  const denied = (await requireOwner(request)) ?? pocketBaseNotReady(request);
  if (denied) return denied;
  const userId = new URL(request.url).searchParams.get("userId") ?? "";
  if (!isValidRecordId(userId)) return errorResponse(t("ownerUserNotFound"), 404);
  try {
    const [membership, templates] = await Promise.all([getMembership(userId), listTemplates()]);
    return NextResponse.json({ membership, templates });
  } catch (error) {
    console.error("Owner membership load failed:", error instanceof Error ? error.name : "unknown");
    return errorResponse(t("ownerSubscriptionLoadFailed"), 502);
  }
}

/** POST → assigns a standard or custom plan, manual or through a Mercado Pago link. */
export async function POST(request: Request) {
  const guard = await ownerWriteGuard(request);
  if ("response" in guard) return guard.response;
  const parsed = await parseBody(request, assignSchema);
  if ("response" in parsed) return parsed.response;
  const result = await assignMembership(request, guard.owner, parsed.data, backUrl(request));
  return result.ok ? NextResponse.json(result.value, { status: 201 }) : errorResponse(errorTranslator(request)(result.error), result.status);
}
