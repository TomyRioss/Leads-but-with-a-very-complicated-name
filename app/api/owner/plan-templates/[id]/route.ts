import { NextResponse } from "next/server";
import { templateSchema } from "@/lib/membership";
import { errorTranslator } from "@/lib/server/locale";
import { deleteTemplate, updateTemplate } from "@/lib/server/membership";
import { errorResponse, isValidRecordId } from "../../_shared";
import { ownerWriteGuard, parseBody } from "../../_membership";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  const t = errorTranslator(request);
  const guard = await ownerWriteGuard(request);
  if ("response" in guard) return guard.response;
  const { id } = await context.params;
  if (!isValidRecordId(id)) return errorResponse(t("ownerTemplateNotFound"), 404);
  const parsed = await parseBody(request, templateSchema);
  if ("response" in parsed) return parsed.response;
  const result = await updateTemplate(request, guard.owner, id, parsed.data);
  return result.ok ? NextResponse.json(result.value) : errorResponse(t(result.error), result.status);
}

export async function DELETE(request: Request, context: Context) {
  const t = errorTranslator(request);
  const guard = await ownerWriteGuard(request);
  if ("response" in guard) return guard.response;
  const { id } = await context.params;
  if (!isValidRecordId(id)) return errorResponse(t("ownerTemplateNotFound"), 404);
  const result = await deleteTemplate(request, guard.owner, id);
  return result.ok ? NextResponse.json(result.value) : errorResponse(t(result.error), result.status);
}
