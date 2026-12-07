import type { NextResponse } from "next/server";
import type { AppUser } from "@/lib/server/auth";
import type { BusinessScope } from "@/lib/business-scope";
import { rateLimited } from "@/lib/server/rate-limit";
import { json, withUser } from "@/lib/server/workspace/http";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { can } from "@/lib/teams";

export { json };

/** Escrituras del equipo: 40 por minuto por usuario. */
const WRITE_RATE = { max: 40, windowMs: 60_000 } as const;
export const writeLimited = (userId: string) => rateLimited(`team-write:${userId}`, WRITE_RATE.max, WRITE_RATE.windowMs);

/**
 * Sesión + negocio activo + permiso team_manage (owner y admin). Sin sesión 401; sin negocio activo 404 not_found;
 * vendedor 403 forbidden. `handler` recibe el scope con el dueño que paga, el actor y su rol.
 */
export function withTeamManager(request: Request, label: string, handler: (user: AppUser, scope: BusinessScope) => Promise<NextResponse>): Promise<NextResponse> {
  return withUser(request, label, async (user) => {
    const scope = await resolveBusinessScope(user.id);
    if (!scope.businessId) return json({ error: "not_found" }, 404);
    if (!can(scope.role, "team_manage")) return json({ error: "forbidden" }, 403);
    return handler(user, scope);
  });
}

/** Igual que withTeamManager pero solo el dueño del negocio activo (admin y vendedor 403 forbidden): lo que el dueño decide y no delega. */
export function withTeamOwner(request: Request, label: string, handler: (user: AppUser, scope: BusinessScope) => Promise<NextResponse>): Promise<NextResponse> {
  return withUser(request, label, async (user) => {
    const scope = await resolveBusinessScope(user.id);
    if (!scope.businessId) return json({ error: "not_found" }, 404);
    if (scope.role !== "owner") return json({ error: "forbidden" }, 403);
    return handler(user, scope);
  });
}
