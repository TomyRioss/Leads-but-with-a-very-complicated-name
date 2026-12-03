import { getWhatsAppMessageStatus, isWhatsAppConfigured, WhatsAppNotConnectedError } from "@/lib/server/whatsapp";
import { guardActive } from "@/lib/server/teams/guard";
import { json, requireUser } from "../../../google/_shared";

export async function GET(request: Request, context: { params: Promise<{ ref: string }> }) {
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  const { ref } = await context.params;
  if (!/^[a-f0-9]{40}$/.test(ref)) return json({ error: "invalid_ref" }, 400);
  if (!isWhatsAppConfigured()) return json({ error: "not_configured" }, 503);
  try {
    const grant = await guardActive(user.id);
    if (!grant.ok) return json({ status: "unknown", connection: "disconnected" });
    return json(await getWhatsAppMessageStatus(grant.scope.userId, ref, grant.scope.businessId));
  } catch (error) {
    // No active business: the message can't be tracked from here.
    if (error instanceof WhatsAppNotConnectedError) return json({ status: "unknown", connection: "disconnected" });
    return json({ error: "status_unavailable" }, 503);
  }
}
