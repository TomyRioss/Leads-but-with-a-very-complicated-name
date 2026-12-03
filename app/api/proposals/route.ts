import { connection } from "next/server";
import { resolveAccess } from "@/lib/server/teams/access";
import { resolveListBusiness } from "@/lib/server/workspace/active";
import { json, withUser } from "@/lib/server/workspace/http";
import { isRecordId } from "@/lib/server/workspace/mapping";
import { decodeCursor, listProposalFeed, normalizeQuery } from "@/lib/server/proposals-feed";

// GET /api/proposals → { businessId, proposals, items, totalItems, nextCursor } del negocio ACTIVO (lista vacía si no hay activo).
// ?business=<id> es solo un override validado: negocio vivo del usuario, si no 404 { error: "not_found" }; id malformado 400.
export async function GET(request: Request) {
  await connection();
  return withUser(request, "proposals list", async (user) => {
    const params = new URL(request.url).searchParams;
    const campaignId = params.get("campaign") ?? undefined;
    const override = params.get("business");
    const token = params.get("cursor");
    const cursor = token ? decodeCursor(token) : null;
    if ((campaignId !== undefined && !isRecordId(campaignId)) || (override !== null && !isRecordId(override)) || (token && !cursor)) return json({ error: "invalid_request" }, 400);
    const resolved = await resolveListBusiness(user.id, override);
    if ("invalid" in resolved) return json({ error: "not_found" }, 404);
    if (!resolved.businessId) return json({ businessId: "", proposals: [], items: [], totalItems: cursor ? null : 0, nextCursor: null });
    const q = normalizeQuery(params.get("q")) || undefined;
    // Las propuestas del negocio cuelgan del dueño (user = dueño): un miembro con acceso lee con el id del dueño.
    const access = await resolveAccess(user.id, resolved.businessId);
    if (!access) return json({ error: "not_found" }, 404);
    // El vendedor solo ve las propuestas que él creó.
    const createdBy = access.role === "seller" ? user.id : undefined;
    return json({ businessId: resolved.businessId, ...(await listProposalFeed(access.ownerUserId, { campaignId, businessId: resolved.businessId, q, createdBy }, cursor)) });
  });
}
