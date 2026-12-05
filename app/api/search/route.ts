import { NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { runBusinessSearch } from "@/lib/server/business-search";
import { errorTranslator, resolveLocale } from "@/lib/server/locale";
import { rateLimited } from "@/lib/server/rate-limit";

export const maxDuration = 300;

// Cada búsqueda gasta Apify y créditos: tope por usuario.
const SEARCH_RATE = { max: 10, windowMs: 60 * 60_000 } as const;

export async function POST(request: Request) {
  const startedAt = Date.now();
  const t = errorTranslator(request);
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToSearch") }, { status: 401 });

  if (rateLimited(`search:${session.user.id}`, SEARCH_RATE.max, SEARCH_RATE.windowMs)) {
    return NextResponse.json({ error: t("authRateLimited") }, { status: 429, headers: { "Retry-After": "3600" } });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: t("invalidRequestBody") }, { status: 400 });
  }
  const result = await runBusinessSearch(session.user, body, { locale: resolveLocale(request), startedAt });
  const response = NextResponse.json(result.body, { status: result.status, headers: result.headers });
  return result.refreshSession ? withRefreshedSession(response, session.token) : response;
}
