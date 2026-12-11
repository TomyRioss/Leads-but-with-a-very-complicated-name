import { isWhatsAppConfigured, requestWhatsAppPairingCode, startWhatsAppSession, stopWhatsAppSession } from "@/lib/server/whatsapp";
import { supportBlocked } from "@/lib/server/support-mode";
import { rateLimited } from "@/lib/server/rate-limit";
import { guardActive } from "@/lib/server/teams/guard";
import { deleteNumber, isLegacyNumber, sessionRefOf, writeDefaultNumberId } from "@/lib/server/whatsapp-numbers";
import { LEGACY_NUMBER_ID } from "@/lib/whatsapp-numbers";
import { json, requireUser, sameOrigin } from "@/app/api/integrations/google/_shared";
import { notConfiguredState, toClientState } from "../../../_shared";
import { authorizeNumber, isDenied, liveState, workerErrorStatus } from "../../_shared";

const PHONE_RE = /^[1-9][0-9]{7,14}$/;
const PAIRING_RATE = { max: 5, windowMs: 60_000 } as const;
const ID_RE = /^[a-zA-Z0-9]{1,30}$/;
const ACTIONS = ["connect", "pairing-code", "default", "disconnect", "remove"];

type Context = { params: Promise<{ id: string; action: string }> };

/** GET .../status: estado del número (con QR solo para quien lo administra), con la misma forma que /api/integrations/whatsapp/status. */
export async function GET(request: Request, { params }: Context) {
  const { id, action } = await params;
  if (action !== "status" || (id !== LEGACY_NUMBER_ID && !ID_RE.test(id))) return json({ error: "not_found" }, 404);
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isWhatsAppConfigured()) return json(notConfiguredState);
  try {
    const grant = await authorizeNumber(user.id, id);
    if (isDenied(grant)) return json({ error: grant.code }, grant.status);
    return json(await toClientState(await liveState(user.id, grant), grant.payerId, grant.canManage));
  } catch (error) {
    console.error("WhatsApp number status failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "status_failed" }, 503);
  }
}

/** POST .../connect | pairing-code | default | disconnect | remove. Vincular, desvincular y borrar: dueño del personal, o dueño/admin en los del negocio. */
export async function POST(request: Request, { params }: Context) {
  const { id, action } = await params;
  if (!ACTIONS.includes(action) || (id !== LEGACY_NUMBER_ID && !ID_RE.test(id))) return json({ error: "not_found" }, 404);
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isWhatsAppConfigured()) return json(notConfiguredState);
  try {
    const grant = await authorizeNumber(user.id, id);
    if (isDenied(grant)) return json({ error: grant.code }, grant.status);
    const ref = sessionRefOf(grant.number, grant.payerId);

    if (action === "default") {
      // Predeterminado: solo entre los números que el usuario puede usar para enviar, del negocio activo.
      if (!grant.usable) return json({ error: "forbidden" }, 403);
      if (isLegacyNumber(grant.number)) return json({ error: "numbers_unavailable" }, 503);
      const active = await guardActive(user.id);
      if (!active.ok) return json({ error: active.code }, active.status);
      await writeDefaultNumberId(user.id, active.scope.businessId, grant.number.id);
      return json({ ok: true, defaultId: grant.number.id });
    }

    if (!grant.canManage) return json({ error: "forbidden" }, 403);

    if (action === "connect") {
      const session = await startWhatsAppSession(user.id, undefined, ref);
      if (session.status === "disconnected") return json({ error: "connect_failed" }, 502);
      return json(await toClientState(session, grant.payerId));
    }

    if (action === "pairing-code") {
      if (rateLimited(`wa-pairing:${user.id}`, PAIRING_RATE.max, PAIRING_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
      const body = (await request.json().catch(() => null)) as { phone?: unknown } | null;
      const phone = typeof body?.phone === "string" ? body.phone.replace(/[\s\-().+]/g, "") : "";
      if (!PHONE_RE.test(phone)) return json({ error: "invalid_phone" }, 400);
      const { code } = await requestWhatsAppPairingCode(user.id, phone, undefined, ref);
      if (typeof code !== "string" || !/^[A-Z0-9]{8}$/i.test(code)) return json({ error: "pairing_failed" }, 502);
      return json({ code: code.toUpperCase(), expiresInSeconds: 60 });
    }

    // disconnect = cierra la sesión (el número queda en la lista sin vincular); remove = además borra el número.
    const result = await stopWhatsAppSession(user.id, undefined, ref);
    if (action === "remove" && !isLegacyNumber(grant.number)) await deleteNumber(grant.number.id);
    return json(result);
  } catch (error) {
    console.error(`WhatsApp number ${action} failed`, error instanceof Error ? error.message : "unknown");
    return json({ error: `${action.replace("-", "_")}_failed` }, workerErrorStatus(error));
  }
}
