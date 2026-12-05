import { getWhatsAppSession, isWhatsAppConfigured } from "@/lib/server/whatsapp";
import { can } from "@/lib/teams";
import { guardActive } from "@/lib/server/teams/guard";
import { json, requireUser } from "../../google/_shared";
import { notConfiguredState, toClientState } from "../_shared";

export async function GET(request: Request) {
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isWhatsAppConfigured()) return json(notConfiguredState);
  try {
    // ?account=own: el WhatsApp propio del usuario (el de un vendedor); el QR de vinculación es siempre suyo.
    if (new URL(request.url).searchParams.get("account") === "own") {
      const grant = await guardActive(user.id);
      const payer = grant.ok ? grant.scope.userId : user.id;
      return json(await toClientState(await getWhatsAppSession(user.id, undefined, payer), payer));
    }
    // Estado del WhatsApp del negocio activo (del dueño); el cupo mensual es el del plan del dueño. Lo ve cualquier miembro.
    const grant = await guardActive(user.id);
    if (!grant.ok) return json(await toClientState(await getWhatsAppSession(user.id), user.id));
    // El QR de vinculación solo para quien administra integraciones (dueño y admin).
    return json(await toClientState(await getWhatsAppSession(grant.scope.userId, grant.scope.businessId), grant.scope.userId, can(grant.scope.role ?? "owner", "integrations_manage")));
  } catch (error) {
    console.error("WhatsApp status failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "status_failed" }, 503);
  }
}
