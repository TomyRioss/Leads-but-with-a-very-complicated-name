import { isWhatsAppConfigured, startWhatsAppSession, WhatsAppNotConnectedError } from "@/lib/server/whatsapp";
import { supportBlocked } from "@/lib/server/support-mode";
import { json, requireUser, sameOrigin } from "../../google/_shared";
import { guardActive } from "@/lib/server/teams/guard";
import { notConfiguredState, toClientState } from "../_shared";

export async function POST(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isWhatsAppConfigured()) return json(notConfiguredState);
  try {
    // ?account=own: el WhatsApp propio de un vendedor (sesión del worker a nombre del usuario, no de un negocio).
    const personal = new URL(request.url).searchParams.get("account") === "own";
    // Vincular el WhatsApp del negocio: owner y admin (integrations_manage). La sesión es del dueño; el vendedor solo vincula el suyo.
    const grant = await guardActive(user.id, personal ? undefined : "integrations_manage");
    if (!grant.ok) return json({ error: grant.code }, grant.status);
    if (personal && grant.scope.role !== "seller") return json({ error: "forbidden" }, 403);
    const session = personal ? await startWhatsAppSession(user.id, undefined, grant.scope.userId) : await startWhatsAppSession(grant.scope.userId, grant.scope.businessId);
    // Baileys may fail while opening its socket and report `disconnected` without an HTTP error.
    // Surface that failure so the client can explain it and leave the retry button available.
    if (session.status === "disconnected") return json({ error: "connect_failed" }, 502);
    return json(await toClientState(session, grant.scope.userId));
  } catch (error) {
    // Raised before reaching the worker: the user has no active business to link WhatsApp to.
    if (error instanceof WhatsAppNotConnectedError) return json({ error: "no_active_business" }, 409);
    console.error("WhatsApp connect failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "connect_failed" }, 503);
  }
}
