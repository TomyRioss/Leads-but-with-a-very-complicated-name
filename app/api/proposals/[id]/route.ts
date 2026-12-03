import { json, readJson, withUser } from "@/lib/server/workspace/http";
import { proposalOwnerId } from "@/lib/server/teams/proposal-scope";
import { editProposal } from "@/lib/server/workspace/service";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  return withUser(request, "proposal edit", async (user) => {
    const body = await readJson(request);
    if (body === undefined) return json({ error: "invalid_request" }, 400);
    // Owner y admin y vendedores editan propuestas del negocio; se opera con el id del dueño (quien tiene el Gmail / WhatsApp).
    const owner = await proposalOwnerId(user.id, id);
    if (!owner) return json({ error: "not_found" }, 404);
    const outcome = await editProposal(owner.userId, id, body);
    return outcome.ok ? json({ proposal: outcome.value }) : json({ error: outcome.code }, outcome.status);
  });
}
