import { connection } from "next/server";
import { parseSendLimitsPatch } from "@/lib/send-caps";
import { getSendLimitsOverview, writeSendLimits } from "@/lib/server/send-caps";
import { listMembers } from "@/lib/server/teams/service";
import { json, withTeamOwner, writeLimited } from "@/app/api/teams/_shared";
import { readJson } from "@/lib/server/workspace/http";

// Topes de envío del negocio activo. SOLO el dueño (admin y vendedor 403 forbidden; sin sesión 401); todo se valida acá, nunca en el cliente.
// Los topes son opcionales (0 = sin tope) y solo achican el cupo mensual del plan, que siempre manda.
//   GET   → { accounts: { gmail: { dailyCap, sentToday }, whatsapp: { dailyCap, sentToday } },
//             sellers: [{ id (fila de miembro), userId, name, email, active, caps: { gmail: { daily, monthly }, whatsapp: { daily, monthly } }, usage: { gmail: { today, month }, whatsapp: { today, month } } }] }
//         accounts = máximo diario y enviados hoy de la cuenta Gmail / el número de WhatsApp del negocio, sumando a todos los vendedores que lo usan.
//   PATCH { account?: { gmail?: n, whatsapp?: n }, member?: { id, gmail?: { daily?: n, monthly?: n }, whatsapp?: { daily?: n, monthly?: n } } } (n = entero 0..1000000, 0 = sin tope)
//         → 200 { ok: true } | 400 invalid_input | 403 forbidden (no es el dueño, o el miembro no es vendedor) | 404 not_found | 429 rate_limited
export async function GET(request: Request) {
  await connection();
  return withTeamOwner(request, "team send limits", async (_user, scope) => {
    const [members, overview] = await Promise.all([listMembers(scope), getSendLimitsOverview(scope.businessId)]);
    const people = new Map(members.map((member) => [member.id, member]));
    const sellers = overview.sellers.flatMap((seller) => {
      if (!seller.active) return [];
      const person = people.get(seller.id);
      return person ? [{ ...seller, name: person.name, email: person.email }] : [];
    });
    return json({ accounts: overview.accounts, sellers });
  });
}

export async function PATCH(request: Request) {
  return withTeamOwner(request, "team send limits update", async (user, scope) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    const patch = parseSendLimitsPatch(await readJson(request));
    if (!patch) return json({ error: "invalid_input" }, 400);
    const outcome = await writeSendLimits(scope.businessId, patch);
    return outcome.ok ? json({ ok: true }) : json({ error: outcome.code }, outcome.status);
  });
}
