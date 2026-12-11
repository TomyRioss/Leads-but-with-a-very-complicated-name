import { isWhatsAppConfigured, requestWhatsAppPairingCode, WhatsAppNotConnectedError } from "@/lib/server/whatsapp";
import { supportBlocked } from "@/lib/server/support-mode";
import { rateLimited } from "@/lib/server/rate-limit";
import { json, requireUser, sameOrigin } from "../../google/_shared";
import { guardActive } from "@/lib/server/teams/guard";
import { notConfiguredState } from "../_shared";

// Vincular WhatsApp con código (para quien solo tiene el celular y no puede escanear el QR). Mismos permisos que "connect".
const PHONE_RE = /^[1-9][0-9]{7,14}$/;
const RATE = { max: 5, windowMs: 60_000 } as const;

export async function POST(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isWhatsAppConfigured()) return json(notConfiguredState);
  if (rateLimited(`wa-pairing:${user.id}`, RATE.max, RATE.windowMs)) return json({ error: "rate_limited" }, 429);

  const body = (await request.json().catch(() => null)) as { phone?: unknown } | null;
  const phone = typeof body?.phone === "string" ? body.phone.replace(/[\s\-().+]/g, "") : "";
  if (!PHONE_RE.test(phone)) return json({ error: "invalid_phone" }, 400);

  try {
    const personal = new URL(request.url).searchParams.get("account") === "own";
    const grant = await guardActive(user.id, personal ? undefined : "integrations_manage");
    if (!grant.ok) return json({ error: grant.code }, grant.status);
    if (personal && grant.scope.role !== "seller") return json({ error: "forbidden" }, 403);
    const { code } = personal
      ? await requestWhatsAppPairingCode(user.id, phone, undefined, grant.scope.userId)
      : await requestWhatsAppPairingCode(grant.scope.userId, phone, grant.scope.businessId);
    if (typeof code !== "string" || !/^[A-Z0-9]{8}$/i.test(code)) return json({ error: "pairing_failed" }, 502);
    return json({ code: code.toUpperCase(), expiresInSeconds: 60 });
  } catch (error) {
    if (error instanceof WhatsAppNotConnectedError) return json({ error: "no_active_business" }, 409);
    console.error("WhatsApp pairing code failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "pairing_failed" }, 503);
  }
}
