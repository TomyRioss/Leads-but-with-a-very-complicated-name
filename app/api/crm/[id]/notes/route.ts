import { NextResponse } from "next/server";
import { parseCrmNote } from "@/lib/crm";
import { addCrmNote } from "@/lib/server/crm";
import { badRequest, crmAuth, crmError, isId, noStore } from "../../_shared";

/** Agrega una nota al contacto. Body: { body }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await crmAuth(request, true);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const input = await request.json().catch(() => null) as { body?: unknown } | null;
  const body = parseCrmNote(input?.body);
  if (!isId(id) || !body) return badRequest(request);
  try {
    return NextResponse.json({ note: await addCrmNote(auth.scope, id, body) }, { status: 201, headers: noStore });
  } catch (error) {
    return crmError(request, "note", error);
  }
}
