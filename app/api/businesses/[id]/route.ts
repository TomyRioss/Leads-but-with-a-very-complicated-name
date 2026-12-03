import { rateLimited } from "@/lib/server/rate-limit";
import { json, readJson, withUser } from "@/lib/server/workspace/http";
import { deleteBusiness, editBusiness } from "@/lib/server/workspace/service";

// Mis negocios: Administrar / Eliminar (privadas, 401 {error:"unauthorized"} sin sesión; 30 por minuto por usuario → 429 {error:"rate_limited"}).
//   PATCH  /api/businesses/<id> {name, domain, summary, location, headline, valueProps: string[], buyerSearches: string[]}
//          → 200 {business: Business} | 400 {error:"invalid_request"} | 403 {error:"forbidden"} (vendedor: no configura el negocio) | 404 {error:"not_found"} (id inválido o negocio ajeno)
//   DELETE /api/businesses/<id> → 200 {deletedId, activeId} (activeId = activo tras borrar, "" si no queda ninguno) | 403 {error:"forbidden"} (solo el dueño borra) | 404 {error:"not_found"} | 409 {error:"last_business"} | 503 {error:"migration_pending"} (falta la columna businesses.active: no se borró nada)
type Context = { params: Promise<{ id: string }> };

const RATE = { max: 30, windowMs: 60_000 } as const;
const limited = (userId: string) => rateLimited(`business-admin:${userId}`, RATE.max, RATE.windowMs);

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  return withUser(request, "business edit", async (user) => {
    if (limited(user.id)) return json({ error: "rate_limited" }, 429);
    const body = await readJson(request);
    if (body === undefined) return json({ error: "invalid_request" }, 400);
    const outcome = await editBusiness(user.id, id, body);
    return outcome.ok ? json({ business: outcome.value }) : json({ error: outcome.code }, outcome.status);
  });
}

export async function DELETE(request: Request, context: Context) {
  const { id } = await context.params;
  return withUser(request, "business delete", async (user) => {
    if (limited(user.id)) return json({ error: "rate_limited" }, 429);
    const outcome = await deleteBusiness(user.id, id);
    return outcome.ok ? json(outcome.value) : json({ error: outcome.code }, outcome.status);
  });
}
