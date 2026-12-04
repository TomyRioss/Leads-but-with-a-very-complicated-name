import { NextResponse } from "next/server";
import { templateSchema } from "@/lib/membership";
import { errorTranslator } from "@/lib/server/locale";
import { requireOwner } from "@/lib/server/owner";
import { createTemplate, listTemplates } from "@/lib/server/membership";
import { errorResponse, pocketBaseNotReady } from "../_shared";
import { ownerWriteGuard, parseBody } from "../_membership";

export async function GET(request: Request) {
  const denied = (await requireOwner(request)) ?? pocketBaseNotReady(request);
  if (denied) return denied;
  try {
    return NextResponse.json({ items: await listTemplates() });
  } catch {
    return errorResponse(errorTranslator(request)("ownerSubscriptionLoadFailed"), 502);
  }
}

export async function POST(request: Request) {
  const guard = await ownerWriteGuard(request);
  if ("response" in guard) return guard.response;
  const parsed = await parseBody(request, templateSchema);
  if ("response" in parsed) return parsed.response;
  const result = await createTemplate(request, guard.owner, parsed.data);
  return result.ok ? NextResponse.json(result.value, { status: 201 }) : errorResponse(errorTranslator(request)(result.error), result.status);
}
