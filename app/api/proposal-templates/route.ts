import { connection } from "next/server";
import { isTemplateChannel, parseTemplateInput } from "@/lib/proposal-templates";
import { createTemplate, listTemplates } from "@/lib/server/proposal-templates";
import { withTemplates, writeLimited } from "@/lib/server/proposal-templates-http";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { json, readJson } from "@/lib/server/workspace/http";

// Plantillas de propuestas del negocio ACTIVO (el id nunca viene del cliente).
//   GET  /api/proposal-templates[?channel=gmail|whatsapp] → { businessId, templates } (vacío si no hay negocio activo) | 400 invalid_request
//   POST /api/proposal-templates {channel, name, subject, body} → 201 { template } | 400 invalid_request | 409 no_business | 409 limit_reached
export async function GET(request: Request) {
  await connection();
  return withTemplates(request, "templates list", async (user) => {
    const channel = new URL(request.url).searchParams.get("channel");
    if (channel !== null && !isTemplateChannel(channel)) return json({ error: "invalid_request" }, 400);
    const { businessId } = await resolveBusinessScope(user.id);
    if (!businessId) return json({ businessId: "", templates: [] });
    return json({ businessId, templates: await listTemplates(user.id, businessId, channel ?? undefined) });
  });
}

export async function POST(request: Request) {
  return withTemplates(request, "template create", async (user) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    const input = parseTemplateInput(await readJson(request));
    if (!input) return json({ error: "invalid_request" }, 400);
    const { businessId } = await resolveBusinessScope(user.id);
    if (!businessId) return json({ error: "no_business" }, 409);
    const outcome = await createTemplate(user.id, businessId, input);
    return outcome.ok ? json({ template: outcome.value }, 201) : json({ error: outcome.code }, outcome.status);
  });
}
