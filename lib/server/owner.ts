import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { errorTranslator } from "@/lib/server/locale";

export type OwnerIdentity = { id: string; email: string };

/** Resolves the owner behind the request, or the 401/403/503 response to return. */
export async function getOwnerSession(request: Request): Promise<{ owner: OwnerIdentity; token: string } | { response: NextResponse }> {
  const t = errorTranslator(request);
  let session;
  try {
    session = await getCurrentUser(request);
  } catch {
    return { response: NextResponse.json({ error: t("accountService") }, { status: 503 }) };
  }
  if (!session) return { response: NextResponse.json({ error: t("signInToContinue") }, { status: 401 }) };
  if (session.user.role !== "owner") return { response: NextResponse.json({ error: t("ownerOnly") }, { status: 403 }) };
  return { owner: { id: session.user.id, email: session.user.email }, token: session.token };
}

/** Returns null when the request has a PocketBase session of a user with role "owner"; otherwise a 401/403 response. */
export async function requireOwner(request: Request) {
  const session = await getOwnerSession(request);
  return "response" in session ? session.response : null;
}
