import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { isClientId } from "@/lib/server/leadtita-conversations";
import { toTranscript, type TranscriptMessage } from "@/lib/server/leadtita-transcript";
import { isId } from "@/lib/server/teams/access";
import { can, isTeamRole, type TeamRole } from "@/lib/teams";
import { MAX_VISIBLE_MESSAGES, belongsToBusiness, canViewConversation, type TurnRow } from "@/lib/teams-conversation";

// Conversación de Leadtita de un miembro, para el dueño y los admins del negocio activo (solo lectura). Se llega por la fila de
// team_activity "leadtita_message" del propio negocio: de ahí salen el autor y la conversación, nunca de un id que mande el cliente.
// Solo se devuelven los mensajes de turnos registrados en ESTE negocio y posteriores al ingreso del autor.

export type ConversationView = {
  id: string;
  title: string;
  archived: boolean;
  actor: { id: string; name: string; email: string; role: TeamRole };
  messageCount: number;
  truncated: boolean;
  messages: TranscriptMessage[];
};
export type ConversationOutcome = { ok: true; value: ConversationView } | { ok: false; status: 403 | 404; code: "forbidden" | "not_found" };

const quote = (value: string) => JSON.stringify(value);
const TURN_PAGE = 200;
const STORED_MESSAGES = 200;
const notFound: ConversationOutcome = { ok: false, status: 404, code: "not_found" };
const forbidden: ConversationOutcome = { ok: false, status: 403, code: "forbidden" };
const toMs = (value: unknown) => (typeof value === "string" ? Date.parse(value.replace(" ", "T")) : NaN);
const isMissing = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 404;

type ActivityHead = { id: string; business?: string; actor?: string; action?: string; target_type?: string; target_id?: string };
type MemberHead = { role?: unknown; created?: string };
type ConversationRow = { title?: string; messages?: unknown; is_active?: boolean };

async function readOptional<T>(path: string): Promise<T | null> {
  try {
    return await pocketBaseFetch<T>(path);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

export async function readTeamConversation(scope: BusinessScope, activityId: string): Promise<ConversationOutcome> {
  if (!scope.businessId || !can(scope.role, "team_manage")) return forbidden;
  if (!isId(activityId)) return notFound;

  const head = await readOptional<ActivityHead>(`/api/collections/team_activity/records/${encodeURIComponent(activityId)}?fields=id,business,actor,action,target_type,target_id`);
  if (!head || head.action !== "leadtita_message" || head.target_type !== "conversation" || !isId(head.actor) || !isClientId(head.target_id)) return notFound;
  if (head.business !== scope.businessId) return forbidden;
  const actorId = head.actor;
  const conversationId = head.target_id;

  // Rol del autor y desde cuándo está en el negocio (los mensajes anteriores a su ingreso nunca se muestran).
  let targetRole: TeamRole;
  let notBefore: number;
  if (actorId === scope.ownerUserId) {
    const business = await readOptional<{ created?: string }>(`/api/collections/businesses/records/${encodeURIComponent(scope.businessId)}?fields=id,created`);
    targetRole = "owner";
    notBefore = toMs(business?.created);
  } else {
    const params = new URLSearchParams({ filter: `business = ${quote(scope.businessId)} && user = ${quote(actorId)}`, perPage: "1", skipTotal: "1", fields: "role,created" });
    const member = (await readOptional<{ items: MemberHead[] }>(`/api/collections/business_members/records?${params}`))?.items[0];
    if (!member) return notFound;
    targetRole = isTeamRole(member.role) && member.role !== "owner" ? member.role : "seller";
    notBefore = toMs(member.created);
  }
  if (!Number.isFinite(notBefore)) return notFound;
  if (!canViewConversation(scope.role, scope.actorId ?? scope.userId, targetRole, actorId)) return forbidden;

  const turnParams = new URLSearchParams({
    filter: `actor = ${quote(actorId)} && action = "leadtita_message" && target_type = "conversation" && target_id = ${quote(conversationId)}`,
    sort: "-created", perPage: String(TURN_PAGE), skipTotal: "1", fields: "business,created",
  });
  const convoParams = new URLSearchParams({ filter: `user = ${quote(actorId)} && client_id = ${quote(conversationId)}`, perPage: "1", skipTotal: "1", fields: "title,messages,is_active" });
  const [turns, convo, user] = await Promise.all([
    pocketBaseFetch<{ items: { business?: string; created?: string }[] }>(`/api/collections/team_activity/records?${turnParams}`),
    pocketBaseFetch<{ items: ConversationRow[] }>(`/api/collections/leadtita_conversations/records?${convoParams}`),
    readOptional<{ name?: string; email?: string }>(`/api/collections/users/records/${encodeURIComponent(actorId)}?fields=id,name,email`),
  ]);
  const row = convo.items[0];
  if (!row) return notFound;

  const rows: TurnRow[] = turns.items
    .map((turn) => ({ business: turn.business ?? "", at: toMs(turn.created) }))
    .filter((turn) => turn.business && Number.isFinite(turn.at))
    .reverse();
  const stored = (Array.isArray(row.messages) ? row.messages : []).slice(-STORED_MESSAGES);
  const visible = toTranscript(stored).filter((message) => belongsToBusiness(message.at, rows, scope.businessId, notBefore));
  return {
    ok: true,
    value: {
      id: conversationId,
      title: (row.title ?? "").slice(0, 200),
      archived: row.is_active === false,
      actor: { id: actorId, name: user?.name ?? "", email: user?.email ?? "", role: targetRole },
      messageCount: visible.length,
      truncated: visible.length > MAX_VISIBLE_MESSAGES,
      messages: visible.slice(-MAX_VISIBLE_MESSAGES),
    },
  };
}
