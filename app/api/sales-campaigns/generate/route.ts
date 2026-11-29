import { resolveLocale } from "@/lib/server/locale";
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
    const outcome = await generateCampaigns(user.id, business, resolveLocale(request) === "en" ? "en" : "es");
    return outcome.ok ? json(outcome.value) : json({ error: outcome.code }, outcome.status);
  });
}
