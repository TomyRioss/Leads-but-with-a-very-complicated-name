import { NextResponse } from "next/server";
import { parseCrmListName } from "@/lib/crm";
import { createCrmList } from "@/lib/server/crm";
import { badRequest, crmAuth, crmError, noStore } from "../_shared";

/** Crea una lista propia (pestaña "+"). Body: { name }. */
export async function POST(request: Request) {
  const auth = await crmAuth(request, true);
  if ("response" in auth) return auth.response;
  const input = await request.json().catch(() => null) as { name?: unknown } | null;
  const name = parseCrmListName(input?.name);
  if (!name) return badRequest(request);
  try {
    return NextResponse.json({ list: await createCrmList(auth.scope, name) }, { status: 201, headers: noStore });
  } catch (error) {
    return crmError(request, "list create", error);
  }
}
