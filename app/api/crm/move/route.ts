import { NextResponse } from "next/server";
import { CRM_GENERAL_LIST, parseCrmMoveIds } from "@/lib/crm";
import { moveCrmContacts } from "@/lib/server/crm";
import { badRequest, crmAuth, crmError, isId, noStore } from "../_shared";

/** Mueve contactos a una lista ("general" o id de lista). Body: { ids (1 a 100), list }. El alcance del actor se valida en el caso de uso. */
export async function POST(request: Request) {
  const auth = await crmAuth(request, true);
  if ("response" in auth) return auth.response;
  const body = await request.json().catch(() => null) as { ids?: unknown; list?: unknown } | null;
  const ids = parseCrmMoveIds(body?.ids);
  if (!ids || !(body?.list === CRM_GENERAL_LIST || isId(body?.list))) return badRequest(request);
  try {
    return NextResponse.json({ moved: await moveCrmContacts(auth.scope, ids, body.list as string) }, { headers: noStore });
  } catch (error) {
    return crmError(request, "move", error);
  }
}
