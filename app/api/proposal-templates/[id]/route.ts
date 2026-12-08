import { parseTemplatePatch } from "@/lib/proposal-templates";
import { deleteTemplate, getTemplate, patchTemplate } from "@/lib/server/proposal-templates";
import { withTemplates, writeLimited } from "@/lib/server/proposal-templates-http";
import { guardActive } from "@/lib/server/teams/guard";
import { json, readJson } from "@/lib/server/workspace/http";
import { isRecordId } from "@/lib/server/workspace/mapping";

// PATCH  /api/proposal-templates/<id> {name?, subject?, body?} → 200 { template } | 400 invalid_request | 404 not_found (id inválido o plantilla ajena). El canal y el tipo (kind) no se editan.
// DELETE /api/proposal-templates/<id> → 200 { deletedId } | 404 not_found
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  return withTemplates(request, "template edit", async (user) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    if (!isRecordId(id)) return json({ error: "not_found" }, 404);
    // Editar y borrar plantillas: cualquier miembro del negocio activo (owner, admin, vendedor). La plantilla tiene que ser del negocio activo y del dueño.
    const grant = await guardActive(user.id);
    if (!grant.ok) return json({ error: grant.code === "no_active_business" ? "not_found" : grant.code }, grant.code === "no_active_business" ? 404 : grant.status);
    const ownerId = grant.scope.userId;
    const current = await getTemplate(ownerId, id);
    if (!current || (grant.scope.role !== "owner" && current.businessId !== grant.scope.businessId)) return json({ error: "not_found" }, 404);
    const patch = parseTemplatePatch(await readJson(request), current.channel);
    if (!patch) return json({ error: "invalid_request" }, 400);
    const template = await patchTemplate(ownerId, id, patch);
    return template ? json({ template }) : json({ error: "not_found" }, 404);
  });
}

export async function DELETE(request: Request, context: Context) {
  const { id } = await context.params;
  return withTemplates(request, "template delete", async (user) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    if (!isRecordId(id)) return json({ error: "not_found" }, 404);
    const grant = await guardActive(user.id);
    if (!grant.ok) return json({ error: grant.code === "no_active_business" ? "not_found" : grant.code }, grant.code === "no_active_business" ? 404 : grant.status);
    const ownerId = grant.scope.userId;
    const current = await getTemplate(ownerId, id);
    if (!current || (grant.scope.role !== "owner" && current.businessId !== grant.scope.businessId)) return json({ error: "not_found" }, 404);
    return (await deleteTemplate(ownerId, id)) ? json({ deletedId: id }) : json({ error: "not_found" }, 404);
  });
}
