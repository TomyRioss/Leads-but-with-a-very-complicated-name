import { json, readJson, withUser } from "@/lib/server/workspace/http";
import { resolveBusinessScope, setActiveBusiness } from "@/lib/server/workspace/active";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { isRecordId } from "@/lib/server/workspace/mapping";

export async function PATCH(request: Request) {
  return withUser(request, "business activate", async (user) => {
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_request" }, 400);
    const { businessId } = body as { businessId?: unknown };
    // Un id malformado no puede ser un negocio del usuario.
    if (!isRecordId(businessId) || !(await setActiveBusiness(user.id, businessId))) return json({ error: "not_found" }, 404);
    // Traza el cambio en el negocio al que se pasó (el scope ya verifica acceso y rol). Nunca rompe el cambio.
    try {
      logTeamActivity(await resolveBusinessScope(user.id), "business_switch", { targetType: "business", targetId: businessId });
    } catch (error) {
      console.error("Leadta business_switch activity failed:", error instanceof Error ? error.message : "unknown error");
    }
    return json({ activeId: businessId });
  });
}
