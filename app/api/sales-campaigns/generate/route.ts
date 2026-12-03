import { resolveLocale } from "@/lib/server/locale";
import { guardBusiness } from "@/lib/server/teams/guard";
import { generateCampaigns } from "@/lib/server/workspace/generate-campaigns";
import { json, readJson, withUser } from "@/lib/server/workspace/http";
import { isRecordId } from "@/lib/server/workspace/mapping";

// Una llamada de IA (deadline propio de 90s en exploreJson) + altas en PocketBase.
export const maxDuration = 120;

export async function POST(request: Request) {
  return withUser(request, "campaigns generate", async (user) => {
    const body = await readJson(request);
    const business = body && typeof body === "object" ? (body as { business?: unknown }).business : undefined;
    if (!isRecordId(business)) return json({ error: "invalid_request" }, 400);
    // Generar las campañas del negocio es configurarlo: owner y admin (business_config). Las filas cuelgan del dueño.
    const grant = await guardBusiness(user.id, business, "business_config");
    if (!grant.ok) return json({ error: grant.code }, grant.status);
    const outcome = await generateCampaigns(grant.access.ownerUserId, business, resolveLocale(request) === "en" ? "en" : "es", grant.scope);
    return outcome.ok ? json(outcome.value) : json({ error: outcome.code }, outcome.status);
  });
}
