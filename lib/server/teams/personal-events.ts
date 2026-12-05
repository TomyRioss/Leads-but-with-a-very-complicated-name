import "server-only";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { findMembership, isId } from "@/lib/server/teams/access";

// Callbacks del worker de WhatsApp de la cuenta PROPIA de un miembro: la sesión del worker se llama como el usuario (no como un negocio),
// así que el evento solo trae ese id y el lead. El dueño de los datos y el negocio salen del lote del lead, y solo valen si el miembro
// sigue activo en ese negocio (o el lote es suyo). Cualquier otra cosa se ignora: un evento nunca escribe en un negocio ajeno.

type LeadRow = { batch?: unknown; expand?: { batch?: { business?: unknown; user?: unknown } } };

export async function resolvePersonalWhatsAppEvent(sessionKey: string, leadId: string): Promise<{ ownerId: string; businessId: string } | null> {
  if (!isId(sessionKey) || !isId(leadId)) return null;
  let lead: LeadRow;
  try {
    lead = await pocketBaseFetch<LeadRow>(`/api/collections/leads/records/${encodeURIComponent(leadId)}?${new URLSearchParams({ expand: "batch", fields: "batch,expand.batch.business,expand.batch.user" })}`);
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 404) return null;
    throw error;
  }
  const ownerId = lead.expand?.batch?.user;
  const businessId = typeof lead.expand?.batch?.business === "string" ? lead.expand.batch.business : "";
  if (typeof ownerId !== "string" || !isId(ownerId)) return null;
  if (ownerId === sessionKey) return { ownerId, businessId };
  if (!businessId || !(await findMembership(sessionKey, businessId))) return null;
  return { ownerId, businessId };
}
