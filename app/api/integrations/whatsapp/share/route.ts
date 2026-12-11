import { connection } from "next/server";
import { rateLimited } from "@/lib/server/rate-limit";
import { readSellerShare, setOwnShare } from "@/lib/server/teams/whatsapp-share";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { json, readJson, withUser } from "@/lib/server/workspace/http";
import { isShareLevel } from "@/lib/whatsapp-share";

// Qué comparte un vendedor de su WhatsApp con dueño y administradores del negocio activo.
//   GET   → { businessId, role, canShare, level }   level: "none" (default) | "chats" | "manage"
//   PATCH { level } → { level } — SOLO el vendedor dueño del número (el actor es siempre el usuario de la sesión). 400 invalid_input | 403 forbidden | 429 rate_limited
export async function GET(request: Request) {
  await connection();
  return withUser(request, "whatsapp share", async (user) => {
    const scope = await resolveBusinessScope(user.id);
    if (!scope.businessId) return json({ businessId: "", role: null, canShare: false, level: "none" });
    const role = scope.role ?? "owner";
    return json({ businessId: scope.businessId, role, canShare: role === "seller", level: role === "seller" ? await readSellerShare(scope.businessId, user.id) : "none" });
  });
}

export async function PATCH(request: Request) {
  return withUser(request, "whatsapp share set", async (user) => {
    if (rateLimited(`whatsapp-share:${user.id}`, 20, 60_000)) return json({ error: "rate_limited" }, 429);
    const body = await readJson(request) as { level?: unknown } | undefined;
    if (!body || !isShareLevel(body.level)) return json({ error: "invalid_input" }, 400);
    const scope = await resolveBusinessScope(user.id);
    if (!scope.businessId) return json({ error: "no_active_business" }, 409);
    const outcome = await setOwnShare(user.id, scope.businessId, body.level);
    return outcome.ok ? json({ level: outcome.level }) : json({ error: outcome.code }, outcome.status);
  });
}
