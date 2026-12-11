import { getWhatsAppSession, WhatsAppNotConnectedError, WhatsAppUnavailableError } from "@/lib/server/whatsapp";
import { readSellerChannels } from "@/lib/server/teams/send-accounts";
import { guardActive } from "@/lib/server/teams/guard";
import { guardBusiness } from "@/lib/server/teams/guard";
import { getNumber, isLegacyNumber, recordNumberState, sessionRefOf, loadNumbers } from "@/lib/server/whatsapp-numbers";
import { LEGACY_NUMBER_ID, canManageNumber, canUseBusinessNumbers, displayPhone, type WhatsAppNumber } from "@/lib/whatsapp-numbers";
import type { TeamRole } from "@/lib/teams";

// Utilidades de las rutas de varios números de WhatsApp (el prefijo _ las excluye del router).

export type NumberAccess = {
  number: WhatsAppNumber;
  role: TeamRole;
  /** Dueño del negocio del número: la cuenta (plan y cupo mensual) a la que cuentan sus envíos. */
  payerId: string;
  canManage: boolean;
  /** Dueño o admin del negocio activo / vendedor con el toggle del dueño: puede enviar con este número. */
  usable: boolean;
};
export type Denied = { status: 404 | 409; code: "not_found" | "no_active_business" };

/**
 * Autoriza al usuario sobre un número. Un personal ajeno y un número de un negocio sin acceso responden 404 (no se revela que existe).
 * "legacy" = el número virtual del negocio activo (sin fila todavía).
 */
export async function authorizeNumber(userId: string, id: string): Promise<NumberAccess | Denied> {
  if (id === LEGACY_NUMBER_ID) {
    const grant = await guardActive(userId);
    if (!grant.ok) return { status: 409, code: "no_active_business" };
    const { rows } = await loadNumbers(userId, grant.scope.businessId);
    const number = rows.find(isLegacyNumber);
    if (!number) return { status: 404, code: "not_found" };
    return access(userId, number, grant.scope.role ?? "owner", grant.scope.userId, grant.scope.businessId);
  }
  const number = await getNumber(id);
  if (!number) return { status: 404, code: "not_found" };
  if (number.kind === "personal") {
    if (number.ownerUserId !== userId) return { status: 404, code: "not_found" };
    // Un personal cuenta al cupo del negocio activo; sin negocio activo, al propio usuario.
    const active = await guardActive(userId);
    return access(userId, number, active.ok ? active.scope.role ?? "owner" : "owner", active.ok ? active.scope.userId : userId, active.ok ? active.scope.businessId : number.businessId);
  }
  const grant = await guardBusiness(userId, number.businessId);
  if (!grant.ok) return { status: 404, code: "not_found" };
  return access(userId, number, grant.access.role, grant.access.ownerUserId, grant.access.businessId);
}

async function access(userId: string, number: WhatsAppNumber, role: TeamRole, payerId: string, activeBusinessId: string): Promise<NumberAccess> {
  const sellersUse = role === "seller" ? (await readSellerChannels(number.businessId).catch(() => ({ whatsapp: false }))).whatsapp : false;
  const viewer = { userId, role, sellersUseBusiness: sellersUse };
  const usable = number.kind === "personal" || (number.businessId === activeBusinessId && canUseBusinessNumbers(viewer));
  return { number, role, payerId, canManage: canManageNumber(number, { userId, role }), usable };
}

export const isDenied = (value: NumberAccess | Denied): value is Denied => "code" in value;

/** Estado en vivo del número (lo que ve el cliente). El QR de vinculación solo para quien administra el número. */
export async function liveState(userId: string, grant: NumberAccess) {
  const session = await getWhatsAppSession(userId, undefined, sessionRefOf(grant.number, grant.payerId));
  void recordNumberState(grant.number, session.status, session.phone);
  return session;
}

/** Vista de un número para la lista: sin id de sesión; el teléfono completo solo para quien lo administra. */
export function numberView(grant: NumberAccess, live: { status: string; phone: string | null; sentThisMonth: number; queued: number } | null, defaultId: string | null) {
  const phone = live?.phone ?? grant.number.phone;
  return {
    id: grant.number.id,
    kind: grant.number.kind,
    label: grant.number.label,
    phone: displayPhone(phone, grant.canManage),
    status: live?.status ?? "disconnected",
    sentThisMonth: live?.sentThisMonth ?? 0,
    queued: live?.queued ?? 0,
    canManage: grant.canManage,
    usable: grant.usable,
    isDefault: grant.number.id === defaultId,
  };
}

export const workerErrorStatus = (error: unknown) => (error instanceof WhatsAppUnavailableError ? 503 : error instanceof WhatsAppNotConnectedError ? 409 : 503);
