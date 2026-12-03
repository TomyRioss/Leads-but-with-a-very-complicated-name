import { appOrigin, sendTeamInviteEmail } from "@/lib/server/email";
import { resolveLocale } from "@/lib/server/locale";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { countPendingInvites, countRecentMailInvites, createInvite, discardInvite, inviteUrl, MAIL_INVITES_DAILY_LIMIT, PENDING_INVITES_LIMIT } from "@/lib/server/teams/invites";
import { userName } from "@/lib/server/teams/service";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { canGrantRole, isInviteRole } from "@/lib/teams";
import { json, withTeamManager, writeLimited } from "@/app/api/teams/_shared";
import { readJson } from "@/lib/server/workspace/http";
import { rateLimited } from "@/lib/server/rate-limit";

// POST /api/teams/invites {kind:"link"|"email", role:"admin"|"seller", email?, maxUses?} (owner y admin; solo el owner invita admins; maxUses solo en links)
//   → 201 {invite:{id,kind,role,email,expiresAt,url}} | 400 invalid_input | 403 forbidden | 409 invite_limit | 429 rate_limited (también 50 mails por negocio por día) | 502 email_failed
// El token solo viaja en `url` de esta respuesta (y en el mail): en la base queda su sha256.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Mails de invitación: 20 por hora por usuario (anti spam).
const MAIL_RATE = { max: 20, windowMs: 60 * 60_000 } as const;

export async function POST(request: Request) {
  return withTeamManager(request, "team invite create", async (user, scope) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_input" }, 400);
    const { kind, role, email: rawEmail, maxUses: rawMaxUses } = body as { kind?: unknown; role?: unknown; email?: unknown; maxUses?: unknown };
    if ((kind !== "link" && kind !== "email") || !isInviteRole(role)) return json({ error: "invalid_input" }, 400);
    if (!canGrantRole(scope.role, role)) return json({ error: "forbidden" }, 403);
    let maxUses: number | undefined;
    if (rawMaxUses !== undefined && rawMaxUses !== null) {
      if (kind !== "link" || typeof rawMaxUses !== "number" || !Number.isInteger(rawMaxUses) || rawMaxUses < 1 || rawMaxUses > 1000) return json({ error: "invalid_input" }, 400);
      maxUses = rawMaxUses;
    }
    let email = "";
    if (kind === "email") {
      email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
      if (email.length > 254 || !EMAIL.test(email)) return json({ error: "invalid_input" }, 400);
      if (rateLimited(`team-invite-mail:${user.id}`, MAIL_RATE.max, MAIL_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
      // Tope persistente por negocio y día (cuenta filas de team_invites): no se evade cambiando de usuario ni de instancia.
      if ((await countRecentMailInvites(scope.businessId)) >= MAIL_INVITES_DAILY_LIMIT) return json({ error: "rate_limited" }, 429);
    }
    if ((await countPendingInvites(scope.businessId)) >= PENDING_INVITES_LIMIT) return json({ error: "invite_limit" }, 409);

    const { invite, token } = await createInvite({ businessId: scope.businessId, kind, role, email, createdBy: user.id, ...(maxUses ? { maxUses } : {}) });
    const url = inviteUrl(appOrigin(), token);
    if (kind === "email") {
      try {
        const business = await pocketBaseFetch<{ name?: string }>(`/api/collections/businesses/records/${encodeURIComponent(scope.businessId)}?fields=name`);
        await sendTeamInviteEmail({ to: email, locale: resolveLocale(request), businessName: business.name ?? "", inviterName: await userName(user.id), role, url, inviteId: invite.id });
      } catch (error) {
        // El mail no salió: la invitación no queda viva sin que nadie la haya recibido.
        await discardInvite(invite.id);
        console.error("Leadta team invite email failed:", error instanceof Error ? error.message : "unknown error");
        return json({ error: "email_failed" }, 502);
      }
    }
    logTeamActivity(scope, "invite_created", { targetType: "invite", targetId: invite.id, meta: { kind, role } });
    return json({ invite: { id: invite.id, kind: invite.kind, role: invite.role, email: invite.email, expiresAt: invite.expiresAt, url } }, 201);
  });
}
