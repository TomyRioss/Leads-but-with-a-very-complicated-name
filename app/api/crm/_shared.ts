import { NextResponse } from "next/server";
import { requireScope, serverError, isId } from "@/app/api/lead-suite/contacts/validate";
import { errorTranslator } from "@/lib/server/locale";
import { rateLimited } from "@/lib/server/rate-limit";
import { CrmError } from "@/lib/server/crm";
import type { BusinessScope } from "@/lib/business-scope";

export { isId };

const WRITES_PER_MINUTE = 120;

/** Sesión + negocio activo (401 sin sesión). Las escrituras además tienen tope por minuto y por usuario. */
export async function crmAuth(request: Request, write = false): Promise<{ scope: BusinessScope } | { response: NextResponse }> {
  const auth = await requireScope(request);
  if ("response" in auth) return auth;
  if (write && rateLimited(`crm-write:${auth.userId}`, WRITES_PER_MINUTE, 60_000)) return { response: NextResponse.json({ error: errorTranslator(request)("generic") }, { status: 429 }) };
  return { scope: auth.scope };
}

export const badRequest = (request: Request) => NextResponse.json({ error: errorTranslator(request)("generic") }, { status: 400 });
export const noStore = { "Cache-Control": "no-store" };

/** CrmError → su estado HTTP; cualquier otro error → 502 genérico. */
export function crmError(request: Request, label: string, error: unknown) {
  if (error instanceof CrmError) return NextResponse.json({ error: errorTranslator(request)("generic"), code: error.code }, { status: error.status });
  return serverError(request, `crm ${label}`, error);
}
