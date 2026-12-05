import { parseSellerChannelsPatch, writeSellerChannels } from "@/lib/server/teams/send-accounts";
import { json, withTeamManager, writeLimited } from "@/app/api/teams/_shared";
import { readJson } from "@/lib/server/workspace/http";

// Toggles del dueño del negocio activo (owner y admin; vendedor 403 forbidden): si los vendedores pueden usar el Gmail / WhatsApp del negocio.
//   PATCH {gmail?: boolean, whatsapp?: boolean} → 200 {sellerChannels:{gmail,whatsapp}} | 400 invalid_input | 403 forbidden | 429 rate_limited
// Apagado (por defecto) = el vendedor solo envía con su propia cuenta conectada; el servidor lo valida en cada envío.
export async function PATCH(request: Request) {
  return withTeamManager(request, "team seller channels", async (user, scope) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    const patch = parseSellerChannelsPatch(await readJson(request));
    if (!patch) return json({ error: "invalid_input" }, 400);
    return json({ sellerChannels: await writeSellerChannels(scope.businessId, patch) });
  });
}
