import { NextResponse } from "next/server";
import { parseCrmListName } from "@/lib/crm";
import { deleteCrmList, renameCrmList } from "@/lib/server/crm";
import { badRequest, crmAuth, crmError, isId, noStore } from "../../_shared";

type Context = { params: Promise<{ id: string }> };

/** Renombra una lista. Body: { name }. */
export async function PATCH(request: Request, { params }: Context) {
  const auth = await crmAuth(request, true);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const input = await request.json().catch(() => null) as { name?: unknown } | null;
  const name = parseCrmListName(input?.name);
  if (!isId(id) || !name) return badRequest(request);
  try {
    return NextResponse.json({ list: await renameCrmList(auth.scope, id, name) }, { headers: noStore });
  } catch (error) {
    return crmError(request, "list rename", error);
  }
}

/** Borra una lista: sus contactos vuelven a "General". */
export async function DELETE(request: Request, { params }: Context) {
  const auth = await crmAuth(request, true);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (!isId(id)) return badRequest(request);
  try {
    await deleteCrmList(auth.scope, id);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    return crmError(request, "list delete", error);
  }
}
