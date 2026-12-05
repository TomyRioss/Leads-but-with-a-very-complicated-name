import { connection } from "next/server";
import { isAccountChoice, isSendChannel } from "@/lib/channel-accounts";
import { getDailySends } from "@/lib/server/daily-sends";
import { rateLimited } from "@/lib/server/rate-limit";
import { accountsState, contextOfScope, setMemberAccount } from "@/lib/server/teams/send-accounts";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { json, readJson, withUser } from "@/lib/server/workspace/http";

// Cuentas de envío de quien consulta en su negocio activo (cualquier miembro).
//   GET   /api/integrations/accounts → { businessId, role, channels: { email, whatsapp }, today: { email, whatsapp } }
//         cada canal: { businessEnabled (el dueño habilitó la cuenta del negocio para vendedores), businessConnected, ownConnected, selection ("own" | "business" | null = automático), effective (cuenta con la que saldría un envío ahora) }
//         today = enviados hoy por quien consulta (hora de Buenos Aires), solo informativo.
//   PATCH { channel: "email" | "whatsapp", account: "own" | "business" } → { selection } — solo vendedores; "business" exige el toggle del dueño. 400 invalid_input | 403 forbidden / business_account_not_allowed | 429 rate_limited
export async function GET(request: Request) {
  await connection();
  return withUser(request, "channel accounts", async (user) => {
    const scope = await resolveBusinessScope(user.id);
    if (!scope.businessId) return json({ businessId: "", role: null, channels: null, today: await getDailySends(user.id) });
    const ctx = contextOfScope(scope);
    const [email, whatsapp, today] = await Promise.all([accountsState("email", ctx), accountsState("whatsapp", ctx), getDailySends(user.id)]);
    return json({ businessId: scope.businessId, role: scope.role ?? "owner", channels: { email, whatsapp }, today });
  });
}

export async function PATCH(request: Request) {
  return withUser(request, "channel account select", async (user) => {
    if (rateLimited(`channel-account:${user.id}`, 40, 60_000)) return json({ error: "rate_limited" }, 429);
    const body = await readJson(request) as { channel?: unknown; account?: unknown } | undefined;
    if (!body || !isSendChannel(body.channel) || !isAccountChoice(body.account)) return json({ error: "invalid_input" }, 400);
    const scope = await resolveBusinessScope(user.id);
    if (!scope.businessId) return json({ error: "no_active_business" }, 409);
    const outcome = await setMemberAccount(user.id, scope.businessId, body.channel, body.account);
    return outcome.ok ? json({ selection: outcome.accounts[body.channel] }) : json({ error: outcome.code }, outcome.status);
  });
}
