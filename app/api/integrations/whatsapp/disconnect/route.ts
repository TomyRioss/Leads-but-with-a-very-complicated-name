import { isWhatsAppConfigured, stopBusinessWhatsAppSession, stopWhatsAppSession, WhatsAppNotConnectedError } from "@/lib/server/whatsapp";
import { supportBlocked } from "@/lib/server/support-mode";
import { guardActive } from "@/lib/server/teams/guard";
import { json, requireUser, sameOrigin } from "../../google/_shared";

export async function POST(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isWhatsAppConfigured()) return json({ status: "disconnected" });
  try {
    // ?account=own: cada usuario desvincula su propio WhatsApp (nunca el del negocio).
    if (new URL(request.url).searchParams.get("account") === "own") {
      // La sesión propia pertenece a la cuenta del dueño del negocio activo (cupo mensual); sin negocio activo, a la del propio usuario.
      const own = await guardActive(user.id);
      return json(await stopWhatsAppSession(user.id, undefined, own.ok ? own.scope.userId : user.id));
    }
    const grant = await guardActive(user.id, "integrations_manage");
    if (!grant.ok) return grant.code === "no_active_business" ? json({ status: "disconnected" }) : json({ error: grant.code }, grant.status);
    return json(await stopBusinessWhatsAppSession(grant.scope.businessId, grant.scope.userId));
  } catch (error) {
    // No active business: nothing is linked.
    if (error instanceof WhatsAppNotConnectedError) return json({ status: "disconnected" });
    console.error("WhatsApp disconnect failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "disconnect_failed" }, 503);
  }
}
