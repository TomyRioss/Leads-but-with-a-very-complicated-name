// Contrato de /api/teams (backend: app/api/teams/**). El cliente usa solo estos tipos.
export type TeamRole = "owner" | "admin" | "seller";
export type InviteRole = "admin" | "seller";

export type TeamMember = {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: TeamRole;
  monthlyCap: number; // créditos por mes; 0 = sin tope
  spentThisMonth: number;
  active: boolean;
  lastActiveAt?: string; // ISO; opcional hasta que el backend lo envíe en la lista
};

export type TeamInvite = {
  id: string;
  kind: "link" | "email";
  role: InviteRole;
  email: string;
  expiresAt: string;
  uses: number;
  url?: string;
};

export type TeamPayload = {
  business: { id: string; name: string };
  role: TeamRole;
  actorId?: string; // quien consulta (para reconocer su propia fila)
  members: TeamMember[];
  invites: TeamInvite[];
};

export const ACTIVITY_ACTIONS = [
  "lead_search", "people_search", "lead_analysis", "leadtita_message", "lead_status_change", "lead_update", "lead_contact_note",
  "message_sent_whatsapp", "message_sent_email", "message_scheduled", "campaign_create", "proposal_create", "export_csv", "export_xlsx",
  "invite_created", "invite_revoked", "member_joined", "member_updated", "member_removed", "business_switch", "credits_refund",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export type ActivityItem = {
  id: string;
  actor: { id: string; name: string; email: string; role: TeamRole };
  action: string;
  targetType: string;
  targetId: string;
  credits: number;
  meta: Record<string, unknown> | null;
  created: string;
};

export type MemberSummary = {
  userId: string;
  name: string;
  email: string;
  role: TeamRole;
  credits: number;
  searches: number;
  leads: number;
  messages: number;
  lastActiveAt: string | null;
};

export type ActivityPayload = {
  items: ActivityItem[];
  page: number;
  totalPages: number;
  summary: { byMember: MemberSummary[] };
};
