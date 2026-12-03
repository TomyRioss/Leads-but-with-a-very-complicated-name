import { parseTemplatePatch } from "@/lib/proposal-templates";
import { deleteTemplate, getTemplate, patchTemplate } from "@/lib/server/proposal-templates";
import { withTemplates, writeLimited } from "@/lib/server/proposal-templates-http";
import { json, readJson } from "@/lib/server/workspace/http";
import { isRecordId } from "@/lib/server/workspace/mapping";

// PATCH  /api/proposal-templates/<id> {name?, subject?, body?} → 200 { template } | 400 invalid_request | 404 not_found (id inválido o plantilla ajena)
// DELETE /api/proposal-templates/<id> → 200 { deletedId } | 404 not_found
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  return withTemplates(request, "template edit", async (user) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    if (!isRecordId(id)) return json({ error: "not_found" }, 404);
    const current = await getTemplate(user.id, id);
    if (!current) return json({ error: "not_found" }, 404);
    const patch = parseTemplatePatch(await readJson(request), current.channel);
    if (!patch) return json({ error: "invalid_request" }, 400);
    const template = await patchTemplate(user.id, id, patch);
    return template ? json({ template }) : json({ error: "not_found" }, 404);
  });
}

export async function DELETE(request: Request, context: Context) {
  const { id } = await context.params;
  return withTemplates(request, "template delete", async (user) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    if (!isRecordId(id)) return json({ error: "not_found" }, 404);
    return (await deleteTemplate(user.id, id)) ? json({ deletedId: id }) : json({ error: "not_found" }, 404);
  });
}
