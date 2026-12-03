import { connection } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { isPocketBaseConfigured } from "@/lib/server/pocketbase";
import { clientIp, rateLimited } from "@/lib/server/rate-limit";
import { acceptInvite, isInviteToken, peekInviteWithBusiness } from "@/lib/server/teams/invites";
import { json, readJson, withUser } from "@/lib/server/workspace/http";

// Aceptación de invitaciones de equipo.
//   GET  /api/teams/join?token= (público) → 200 {business:{name}, role, email?, valid:true, hasSession}
//        | 404 {error:"invalid_token", valid:false, hasSession} (desconocido, mal formado, revocado o mail ya usado)
//        | 410 {error:"expired", valid:false, business:{name}, hasSession}
//   POST /api/teams/join {token} (con sesión) → 200 {businessId} y deja el negocio activo
//        | 401 unauthorized (la UI manda a /register?invite=token o /login?invite=token) | 404 invalid_token | 410 expired | 403 email_mismatch | 403 forbidden | 403 removed (lo quitaron del equipo: solo un admin lo reactiva) | 409 team_full | 400 invalid_input | 429 rate_limited
const JOIN_STATUS: Record<string, number> = { invalid_token: 404, expired: 410, email_mismatch: 403, forbidden: 403, removed: 403, team_full: 409 };
// Sondeo de tokens: 30 por minuto por IP en GET; 10 cada 10 minutos por IP y usuario en POST.
const PEEK_RATE = { max: 30, windowMs: 60_000 } as const;
const JOIN_RATE = { max: 10, windowMs: 10 * 60_000 } as const;

async function hasSession(request: Request): Promise<boolean> {
  try {
    return Boolean(await getCurrentUser(request));
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  await connection();
  if (rateLimited(`team-join-peek:${clientIp(request)}`, PEEK_RATE.max, PEEK_RATE.windowMs)) return json({ error: "rate_limited", valid: false }, 429);
  const session = hasSession(request);
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!isInviteToken(token)) return json({ error: "invalid_token", valid: false, hasSession: await session }, 404);
  if (!isPocketBaseConfigured()) return json({ error: "account_unavailable", valid: false, hasSession: await session }, 503);
  try {
    const peeked = await peekInviteWithBusiness(token);
    if (peeked.code === "invalid_token") return json({ error: "invalid_token", valid: false, hasSession: await session }, 404);
    if (peeked.code === "expired") return json({ error: "expired", valid: false, business: { name: peeked.businessName }, hasSession: await session }, 410);
    return json({ business: { name: peeked.businessName }, role: peeked.role, ...(peeked.email ? { email: peeked.email } : {}), valid: true, hasSession: await session });
  } catch (error) {
    console.error("Leadta team join peek failed:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "account_unavailable", valid: false, hasSession: await session }, 503);
  }
}

export async function POST(request: Request) {
  return withUser(request, "team join", async (user) => {
    if (rateLimited(`team-join:${clientIp(request)}:${user.id}`, JOIN_RATE.max, JOIN_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
    const body = await readJson(request);
    const token = body && typeof body === "object" && !Array.isArray(body) ? (body as { token?: unknown }).token : undefined;
    if (!isInviteToken(token)) return json({ error: "invalid_input" }, 400);
    const result = await acceptInvite(token, { id: user.id, email: user.email });
    return result.ok ? json({ businessId: result.businessId }) : json({ error: result.code }, JOIN_STATUS[result.code] ?? 400);
  });
}
