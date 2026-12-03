import { connection } from "next/server";
import { resolveLocale } from "@/lib/server/locale";
import { generateAnalysis, readAnalysis } from "@/lib/server/workspace/business-analysis";
import { json, readJson, withUser } from "@/lib/server/workspace/http";

// Análisis IA del negocio en Mis campañas (privadas: 401 {error:"unauthorized"} sin sesión).
//   GET  /api/businesses/<id>/analysis → 200 {analysis: BusinessAnalysis | null} | 404 {error:"not_found"} (id inválido o negocio ajeno)
//   POST /api/businesses/<id>/analysis {regenerate?: boolean} → 200 {analysis, generated} | 400 invalid_request | 404 not_found | 429 rate_limited | 502 generate_failed
// Una llamada de IA (deadline propio de 90s en exploreJson) + un PATCH a PocketBase. El cliente hace un POST solo si el GET devuelve null (generación automática); regenerate:true tiene tope 10/h.
export const maxDuration = 120;

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  await connection();
  const { id } = await context.params;
  return withUser(request, "business analysis read", async (user) => {
    const outcome = await readAnalysis(user.id, id);
    return outcome.ok ? json(outcome.value) : json({ error: outcome.code }, outcome.status);
  });
}

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return withUser(request, "business analysis generate", async (user) => {
    const body = await readJson(request);
    if (!body || typeof body !== "object") return json({ error: "invalid_request" }, 400);
    const regenerate = (body as { regenerate?: unknown }).regenerate === true;
    const outcome = await generateAnalysis(user.id, id, resolveLocale(request) === "en" ? "en" : "es", regenerate);
    return outcome.ok ? json(outcome.value) : json({ error: outcome.code }, outcome.status);
  });
}
