import { NextResponse } from "next/server";
import { deleteCrmNote } from "@/lib/server/crm";
import { badRequest, crmAuth, crmError, isId, noStore } from "../../_shared";

/** Borra una nota: su autor, o dueño/admin. */
export async function DELETE(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const auth = await crmAuth(request, true);
  if ("response" in auth) return auth.response;
  const { noteId } = await params;
  if (!isId(noteId)) return badRequest(request);
  try {
    await deleteCrmNote(auth.scope, noteId);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    return crmError(request, "note delete", error);
  }
}
