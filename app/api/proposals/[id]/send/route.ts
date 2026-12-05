import { json, withUser } from "@/lib/server/workspace/http";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { proposalOwnerId } from "@/lib/server/teams/proposal-scope";
import { sendProposal } from "@/lib/server/workspace/service";

export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return withUser(request, "proposal send", async (user) => {
    // El envío usa el Gmail / WhatsApp del negocio (del dueño) y su plan; el vendedor solo lo usa.
    const owner = await proposalOwnerId(user.id, id);
    if (!owner) return json({ error: "not_found" }, 404);
    const outcome = await sendProposal(owner.userId, id, user.id);
    if (outcome.ok) logTeamActivity(owner.scope, outcome.value.channel === "gmail" ? "message_sent_email" : "message_sent_whatsapp", { targetType: "proposal", targetId: id, meta: { source: "proposal" } });
    return outcome.ok ? json({ proposal: outcome.value }) : json({ error: outcome.code }, outcome.status);
  });
}
