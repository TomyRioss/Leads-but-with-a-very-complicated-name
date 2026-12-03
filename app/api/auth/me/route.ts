import { connection, NextResponse } from "next/server";
import { clearSessionCookie, getCurrentUser, withRefreshedSession, type AppUser } from "@/lib/server/auth";
import { errorTranslator } from "@/lib/server/locale";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { listMemberships, type Membership } from "@/lib/server/teams/access";
import { resolveBusinessScope } from "@/lib/server/workspace/active";

type MeMembership = { businessId: string; businessName: string; role: Membership["role"] };

/** Membresías activas (incluye las filas owner de los negocios propios); [] ante error o colección ausente: /me nunca falla por equipos. */
async function safeMemberships(userId: string): Promise<Membership[]> {
  try {
    return await listMemberships(userId);
  } catch (error) {
    console.error("Leadta memberships failed:", error instanceof Error ? error.message : "unknown error");
    return [];
  }
}

/**
 * Los créditos son del dueño del negocio: quien opera en un negocio ajeno (cuenta member, o dueña de otro negocio que se unió a uno)
 * ve el saldo del dueño del negocio activo. Sin membresías ajenas no hay consultas extra.
 */
async function sharedCredits(user: AppUser, memberships: Membership[]): Promise<number> {
  if (user.kind !== "member" && !memberships.some((membership) => membership.role !== "owner")) return user.credits;
  try {
    const scope = await resolveBusinessScope(user.id);
    if (!scope.businessId || scope.userId === user.id) return user.kind === "member" ? 0 : user.credits;
    const owner = await pocketBaseFetch<{ credits?: number }>(`/api/collections/users/records/${encodeURIComponent(scope.userId)}?fields=credits`);
    return typeof owner.credits === "number" && owner.credits >= 0 ? owner.credits : 0;
  } catch (error) {
    console.error("Leadta shared credits failed:", error instanceof Error ? error.message : "unknown error");
    return user.credits;
  }
}

export async function GET(request: Request) {
  const t = errorTranslator(request);
  await connection();
  try {
    const session = await getCurrentUser(request);
    if (!session) {
      const response = NextResponse.json({ user: null });
      clearSessionCookie(response);
      return response;
    }
    const memberships = await safeMemberships(session.user.id);
    const credits = await sharedCredits(session.user, memberships);
    const list: MeMembership[] = memberships.map(({ businessId, businessName, role }) => ({ businessId, businessName, role }));
    return withRefreshedSession(NextResponse.json({ user: { ...session.user, credits }, memberships: list }), session.token);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
}
