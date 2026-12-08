import { isTemplateChannel, isTemplateKind, TEMPLATE_LIMITS } from "@/lib/proposal-templates";
import { resolveLocale } from "@/lib/server/locale";
import { generateTemplateDraft } from "@/lib/server/proposal-templates-generate";
import { withTemplates } from "@/lib/server/proposal-templates-http";
import { rateLimited } from "@/lib/server/rate-limit";
import { guardActive } from "@/lib/server/teams/guard";
import { json, readJson } from "@/lib/server/workspace/http";
import { getBusiness } from "@/lib/server/workspace/repository";

// "Crear con Leadtita": una llamada de IA (deadline propio de 60 s) sobre el negocio activo. NO guarda: devuelve el borrador.
//   POST /api/proposal-templates/generate {channel, kind?: "proposal"|"followup" (default proposal), instruction?} → { draft: {channel, kind, name, subject, body} }
//        | 400 invalid_request | 409 no_business | 429 rate_limited | 502 generate_failed
export const maxDuration = 90;
const GENERATE_RATE = { max: 10, windowMs: 60 * 60_000 } as const;

export async function POST(request: Request) {
  return withTemplates(request, "template generate", async (user) => {
    const body = await readJson(request);
    const input = body && typeof body === "object" && !Array.isArray(body) ? body as { channel?: unknown; kind?: unknown; instruction?: unknown } : null;
    if (!input || !isTemplateChannel(input.channel) || (input.kind !== undefined && !isTemplateKind(input.kind)) || (input.instruction !== undefined && typeof input.instruction !== "string")) return json({ error: "invalid_request" }, 400);
    const instruction = (input.instruction ?? "").trim();
    if (instruction.length > TEMPLATE_LIMITS.instruction) return json({ error: "invalid_request" }, 400);
    // El borrador es parte de crear plantillas: cualquier miembro del negocio activo.
    const grant = await guardActive(user.id);
    if (!grant.ok) return json({ error: grant.code === "no_active_business" ? "no_business" : grant.code }, grant.status);
    const business = await getBusiness(grant.scope.userId, grant.scope.businessId);
    if (!business) return json({ error: "no_business" }, 409);
    if (rateLimited(`proposal-template-generate:${user.id}`, GENERATE_RATE.max, GENERATE_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
    try {
      return json({ draft: await generateTemplateDraft(business, input.channel, isTemplateKind(input.kind) ? input.kind : "proposal", instruction, resolveLocale(request) === "en" ? "en" : "es") });
    } catch (error) {
      console.error("Proposal template generate failed", error instanceof Error ? error.message : "unknown");
      return json({ error: "generate_failed" }, 502);
    }
  });
}
