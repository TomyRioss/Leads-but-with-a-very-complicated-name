import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import { isId, scopeForBusiness } from "@/lib/server/teams/access";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { getProposal, leadInBusiness } from "@/lib/server/workspace/repository";

/**
 * Dueño de datos de una propuesta a la que el usuario tiene acceso (propia o de un negocio donde es miembro), con el scope del actor.
 * Los casos de uso de propuestas (editar, enviar) operan con el id del dueño: es quien tiene el Gmail / WhatsApp y el plan. null = sin acceso.
 * Un vendedor solo accede a las propuestas que él creó (created_by) y cuyo lead ve con su scope; el resto responde como inexistente.
 */
export async function proposalOwnerId(actorId: string, proposalId: string): Promise<{ userId: string; scope: BusinessScope } | null> {
  if (!isId(proposalId)) return null;
  const proposal = await getProposal(actorId, proposalId);
  if (!proposal) return null;
  const scope = await scopeForBusiness(actorId, proposal.businessId);
  if (!scope) return null;
  if (scope.role === "seller") {
    const row = await pocketBaseFetch<{ created_by?: string }>(`/api/collections/proposals/records/${encodeURIComponent(proposalId)}?fields=created_by`).catch(() => null);
    if (!row || row.created_by !== actorId) return null;
    if (proposal.leadId && !(await leadInBusiness(actorId, proposal.leadId, proposal.businessId))) return null;
  }
  return { userId: scope.userId, scope };
}
