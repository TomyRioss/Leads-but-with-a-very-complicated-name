import { connection, NextResponse } from "next/server";
import { clearSessionCookie, getCurrentUser, withRefreshedSession, type AppUser } from "@/lib/server/auth";
import { errorTranslator } from "@/lib/server/locale";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { listMemberships, type Membership } from "@/lib/server/teams/access";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { clearSupportOnly, leaveSupportCookies, logSupport, readSupportOwner, supportModeActive } from "@/lib/server/support-mode";
import { supportSecondsLeft, tokenExpiry } from "@/lib/support-mode";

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
    const inSupport = Boolean(session) && session?.user.role !== "owner" && supportModeActive(request);
    const staleSupport = session?.user.role === "owner" && supportModeActive(request);
    if (!session && supportModeActive(request)) {
      // Venció el token de apoyo: el owner vuelve a su propia sesión sin tener que iniciar sesión de nuevo.
      const owner = await readSupportOwner(request).catch(() => null);
      if (owner) {
        const response = NextResponse.json({ user: owner.user, memberships: [], supportExpired: true });
        leaveSupportCookies(response, owner.token);
        logSupport("expired", { id: owner.user.id, email: owner.user.email }, { id: "", email: "" });
        return response;
      }
      const response = NextResponse.json({ user: null });
      clearSessionCookie(response);
      clearSupportOnly(response);
      return response;
    }
    if (!session) {
      const response = NextResponse.json({ user: null });
      clearSessionCookie(response);
      return response;
    }
    const memberships = await safeMemberships(session.user.id);
    const credits = await sharedCredits(session.user, memberships);
    const list: MeMembership[] = memberships.map(({ businessId, businessName, role }) => ({ businessId, businessName, role }));
    let support: { expiresAt: string; ownerEmail: string } | null = null;
    if (inSupport) {
      // Banner de Modo Apoyo: solo se muestra si la cookie guardada es de un owner válido.
      const owner = await readSupportOwner(request).catch(() => null);
      const left = supportSecondsLeft(tokenExpiry(session.token), Date.now());
      if (owner && left > 0) support = { expiresAt: new Date(Date.now() + left * 1000).toISOString(), ownerEmail: owner.user.email };
    }
    const response = withRefreshedSession(NextResponse.json({ user: { ...session.user, credits }, memberships: list, ...(support ? { support } : {}) }), session.token);
    if (staleSupport) clearSupportOnly(response); // un owner con su propia sesión no está en Modo Apoyo: sin bloqueos huérfanos
    return response;
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
}
