import { isWhatsAppConfigured } from "@/lib/server/whatsapp";
import { supportBlocked } from "@/lib/server/support-mode";
import { rateLimited } from "@/lib/server/rate-limit";
import { guardActive } from "@/lib/server/teams/guard";
import { readSellerChannels } from "@/lib/server/teams/send-accounts";
import { createNumber, isLegacyNumber, liveNumberState, loadNumbers, readDefaultNumberId, recordNumberState } from "@/lib/server/whatsapp-numbers";
import {
  MAX_BUSINESS_NUMBERS, MAX_PERSONAL_NUMBERS, availableNumbers, canAddNumber, canManageBusinessNumbers, effectiveDefaultId, isNumberKind, type NumberViewer,
} from "@/lib/whatsapp-numbers";
import { json, requireUser, sameOrigin } from "@/app/api/integrations/google/_shared";
import { numberView, type NumberAccess } from "./_shared";

const LABEL_MAX = 60;
const RATE = { max: 10, windowMs: 60_000 } as const;

/** GET: números que el usuario ve en el negocio activo: sus personales + los del negocio (con su estado en vivo y cuál es el predeterminado). */
export async function GET(request: Request) {
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  try {
    const grant = await guardActive(user.id);
    if (!grant.ok) return json({ error: grant.code }, grant.status);
    const { businessId, userId: payerId } = grant.scope;
    const role = grant.scope.role ?? "owner";
    const configured = isWhatsAppConfigured();
    const sellersUseBusiness = role === "seller" ? (await readSellerChannels(businessId)).whatsapp : false;
    const viewer: NumberViewer = { userId: user.id, role, sellersUseBusiness };
    let snapshot = await loadNumbers(user.id, businessId);
    // Primera vez en un negocio sin fila: el administrador la crea con la sesión histórica (businessId), así lo ya vinculado queda tal cual.
    if (snapshot.persisted && canManageBusinessNumbers(role) && snapshot.rows.some(isLegacyNumber)) {
      await createNumber({ kind: "business", businessId, userId: user.id }).catch(() => undefined);
      snapshot = await loadNumbers(user.id, businessId);
    }
    const defaultId = snapshot.persisted ? await readDefaultNumberId(user.id, businessId) : "";
    const usableRows = availableNumbers(snapshot.rows, viewer, businessId);
    const shownDefault = effectiveDefaultId(usableRows, { viewer, defaultId });
    const lives = configured ? await Promise.all(snapshot.rows.map((row) => liveNumberState(row, user.id, payerId))) : snapshot.rows.map(() => null);
    const numbers = snapshot.rows.map((row, index) => {
      const manage = row.kind === "personal" ? row.ownerUserId === user.id : canManageBusinessNumbers(role);
      const usable = usableRows.some((candidate) => candidate.id === row.id);
      const live = lives[index];
      if (live && snapshot.persisted) void recordNumberState(row, live.status, live.phone);
      return numberView({ number: row, role, payerId, canManage: manage, usable } satisfies NumberAccess, live, shownDefault);
    });
    return json({
      configured,
      persisted: snapshot.persisted,
      role,
      numbers,
      canAddBusiness: snapshot.persisted && canAddNumber("business", snapshot.rows, viewer, businessId),
      canAddPersonal: snapshot.persisted && canAddNumber("personal", snapshot.rows, viewer, businessId),
      limits: { business: MAX_BUSINESS_NUMBERS, personal: MAX_PERSONAL_NUMBERS },
    });
  } catch (error) {
    console.error("WhatsApp numbers list failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "numbers_failed" }, 503);
  }
}

/** POST { kind, label? }: agrega un número (sin vincular todavía). De negocio: solo dueño y admin. Personal: cualquier miembro, solo para sí. */
export async function POST(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isWhatsAppConfigured()) return json({ error: "not_configured" }, 503);
  if (rateLimited(`wa-number-add:${user.id}`, RATE.max, RATE.windowMs)) return json({ error: "rate_limited" }, 429);
  const body = (await request.json().catch(() => null)) as { kind?: unknown; label?: unknown } | null;
  if (!isNumberKind(body?.kind)) return json({ error: "invalid_kind" }, 400);
  const label = typeof body?.label === "string" ? body.label.trim().slice(0, LABEL_MAX) : "";
  try {
    const grant = await guardActive(user.id, body.kind === "business" ? "integrations_manage" : undefined);
    if (!grant.ok) return json({ error: grant.code }, grant.status);
    const created = await createNumber({ kind: body.kind, businessId: grant.scope.businessId, userId: user.id, label });
    if (!created.ok) return json({ error: created.code }, created.code === "limit_reached" ? 409 : 503);
    return json({ id: created.number.id, kind: created.number.kind, label: created.number.label }, 201);
  } catch (error) {
    console.error("WhatsApp number create failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "numbers_failed" }, 503);
  }
}
