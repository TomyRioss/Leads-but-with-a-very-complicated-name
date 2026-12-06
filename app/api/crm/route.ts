import { NextResponse } from "next/server";
import { CRM_GENERAL_LIST, isCrmColumnId, isCrmMode, isCrmStage, type CrmStage } from "@/lib/crm";
import { getCrmBoard, getCrmMeta, listCrmContacts } from "@/lib/server/crm";
import { badRequest, crmAuth, crmError, isId, noStore } from "./_shared";

/** Contactos del CRM del negocio activo. ?mode=mine|unified (unificado solo dueño/admin) &list=general|<id> &stage= | &column=<id de columna> &q= &page= | &board=1 (kanban completo) */
export async function GET(request: Request) {
  const auth = await crmAuth(request);
  if ("response" in auth) return auth.response;
  const params = new URL(request.url).searchParams;
  const mode = params.get("mode") ?? "mine";
  const list = params.get("list") ?? undefined;
  const stage = params.get("stage") ?? undefined;
  const column = params.get("column") ?? undefined;
  const page = Number(params.get("page") ?? 1);
  if (!isCrmMode(mode) || (list && list !== CRM_GENERAL_LIST && !isId(list)) || (stage && !isCrmStage(stage)) || (column && (!isCrmColumnId(column) || !list || list === CRM_GENERAL_LIST)) || !Number.isFinite(page)) return badRequest(request);
  try {
    // ?board=1: todas las columnas del kanban (primera página de cada etapa) en un solo pedido.
    if (params.get("board") === "1") return NextResponse.json({ businessId: auth.scope.businessId, ...(await getCrmBoard(auth.scope, { mode, list, q: params.get("q") ?? undefined })) }, { headers: noStore });
    // ?meta=1: solo alcance y listas (el kanban pide cada columna aparte).
    if (params.get("meta") === "1") return NextResponse.json({ businessId: auth.scope.businessId, ...(await getCrmMeta(auth.scope, mode)) }, { headers: noStore });
    const result = await listCrmContacts(auth.scope, { mode, list, stage: stage as CrmStage | undefined, column, q: params.get("q") ?? undefined, page });
    return NextResponse.json({ businessId: auth.scope.businessId, ...result }, { headers: noStore });
  } catch (error) {
    return crmError(request, "list", error);
  }
}
