import { NextResponse } from "next/server";
import { CRM_GENERAL_LIST, isCrmStage, parseCrmFields, type CrmStage } from "@/lib/crm";
import { getCrmDetail, setCrmFields, setCrmList, setCrmStage } from "@/lib/server/crm";
import { badRequest, crmAuth, crmError, isId, noStore } from "../_shared";

type Context = { params: Promise<{ id: string }> };

/** Ficha del contacto: datos, campos extra, notas y actividad (solo si el lead es del alcance del actor). */
export async function GET(request: Request, { params }: Context) {
  const auth = await crmAuth(request);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (!isId(id)) return badRequest(request);
  try {
    return NextResponse.json(await getCrmDetail(auth.scope, id), { headers: noStore });
  } catch (error) {
    return crmError(request, "detail", error);
  }
}

/** Cambia etapa, lista o campos extra. Body: { stage?, list? ("general" o id de lista), fields? }. */
export async function PATCH(request: Request, { params }: Context) {
  const auth = await crmAuth(request, true);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = await request.json().catch(() => null) as { stage?: unknown; list?: unknown; fields?: unknown } | null;
  if (!isId(id) || !body || typeof body !== "object") return badRequest(request);
  const hasStage = body.stage !== undefined;
  const hasList = body.list !== undefined;
  const hasFields = body.fields !== undefined;
  if (!hasStage && !hasList && !hasFields) return badRequest(request);
  if (hasStage && !isCrmStage(body.stage)) return badRequest(request);
  if (hasList && !(body.list === CRM_GENERAL_LIST || isId(body.list))) return badRequest(request);
  const fields = hasFields ? parseCrmFields(body.fields) : undefined;
  if (hasFields && !fields) return badRequest(request);
  try {
    if (hasStage) await setCrmStage(auth.scope, id, body.stage as CrmStage);
    if (hasList) await setCrmList(auth.scope, id, body.list as string);
    if (fields) await setCrmFields(auth.scope, id, fields);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    return crmError(request, "update", error);
  }
}
