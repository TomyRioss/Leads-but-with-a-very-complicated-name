import { connection } from "next/server";
import { isTemplateChannel, isTemplateKind, parseTemplateInput } from "@/lib/proposal-templates";
import { createTemplate, listTemplates } from "@/lib/server/proposal-templates";
import { withTemplates, writeLimited } from "@/lib/server/proposal-templates-http";
import { guardActive } from "@/lib/server/teams/guard";
import { json, readJson } from "@/lib/server/workspace/http";

// Plantillas de propuestas del negocio ACTIVO (el id nunca viene del cliente).
//   GET  /api/proposal-templates[?channel=gmail|whatsapp][&kind=proposal|followup] → { businessId, templates } (vacío si no hay negocio activo) | 400 invalid_request
//   POST /api/proposal-templates {channel, kind?: "proposal"|"followup" (default proposal), name, subject, body} → 201 { template } | 400 invalid_request | 409 no_business | 409 limit_reached
//        | 503 templates_unavailable (también si se pide un seguimiento y la migración de `kind` no está aplicada)
export async function GET(request: Request) {
  await connection();
  return withTemplates(request, "templates list", async (user) => {
    const params = new URL(request.url).searchParams;
    const channel = params.get("channel");
    const kind = params.get("kind");
    if (channel !== null && !isTemplateChannel(channel)) return json({ error: "invalid_request" }, 400);
    if (kind !== null && !isTemplateKind(kind)) return json({ error: "invalid_request" }, 400);
    // Lectura para todo el equipo: las plantillas son del negocio (user = dueño).
    const grant = await guardActive(user.id);
    if (!grant.ok) return json({ businessId: "", templates: [] });
    const { businessId, userId: ownerId } = grant.scope;
    return json({ businessId, templates: await listTemplates(ownerId, businessId, channel ?? undefined, kind ?? undefined) });
  });
}

export async function POST(request: Request) {
  return withTemplates(request, "template create", async (user) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    const input = parseTemplateInput(await readJson(request));
    if (!input) return json({ error: "invalid_request" }, 400);
    // Crear plantillas: cualquier miembro del negocio activo (owner, admin y vendedor). Editar y borrar siguen siendo business_config. La fila cuelga del dueño.
    const grant = await guardActive(user.id);
    if (!grant.ok) return json({ error: grant.code === "no_active_business" ? "no_business" : grant.code }, grant.status);
    const outcome = await createTemplate(grant.scope.userId, grant.scope.businessId, input);
    return outcome.ok ? json({ template: outcome.value }, 201) : json({ error: outcome.code }, outcome.status);
  });
}
