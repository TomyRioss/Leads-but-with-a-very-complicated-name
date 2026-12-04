import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { errorTranslator } from "@/lib/server/locale";
import { sameOrigin } from "@/lib/server/leadtita-conversations";
import { getOwnerSession, type OwnerIdentity } from "@/lib/server/owner";
import { errorResponse, pocketBaseNotReady, readJsonObject } from "./_shared";

/** Guard of the owner write routes: same origin, owner session, PocketBase ready. Returns the owner or the response to send. */
export async function ownerWriteGuard(request: Request): Promise<{ owner: OwnerIdentity } | { response: NextResponse }> {
  if (!sameOrigin(request)) return { response: errorResponse(errorTranslator(request)("ownerOnly"), 403) };
  const session = await getOwnerSession(request);
  if ("response" in session) return session;
  const denied = pocketBaseNotReady(request);
  return denied ? { response: denied } : session;
}

/** Parses the JSON body with a zod schema; a 400 response when it does not match. */
export async function parseBody<T>(request: Request, schema: ZodType<T>): Promise<{ data: T } | { response: NextResponse }> {
  const body = await readJsonObject(request);
  const parsed = body ? schema.safeParse(body) : null;
  return parsed?.success ? { data: parsed.data } : { response: errorResponse(errorTranslator(request)("ownerInvalidData"), 400) };
}
