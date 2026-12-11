import { NextResponse } from "next/server";
import { authorizeShared, listSharedThread } from "@/lib/server/shared-whatsapp";
import { rateLimited } from "@/lib/server/rate-limit";
import { requireScope, serverError } from "../../contacts/validate";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Chat de un lead por el WhatsApp de un vendedor que lo compartió. ?leadId=&seller=<userId del vendedor>
 * Solo dueño/admin del negocio activo y solo si el vendedor comparte AHORA (chats o administración): revocar corta el acceso en el siguiente request.
 * → { items, lead, seller: { id, name }, canManage }. 401 sin sesión | 403 forbidden | 404 not_found.
 */
export async function GET(request: Request) {
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  if (rateLimited(`shared-thread:${auth.userId}`, 120, 60_000)) return json({ error: "rate_limited", code: "rate_limited" }, 429);
  const params = new URL(request.url).searchParams;
  const leadId = params.get("leadId") ?? "";
  const seller = params.get("seller") ?? "";
  try {
    const access = await authorizeShared(auth.scope, seller, "read");
    if (!access.ok) return json({ error: access.code, code: access.code }, access.status);
    const thread = await listSharedThread(auth.scope, access, leadId);
    if (!thread) return json({ error: "not_found", code: "not_found" }, 404);
    return json({ ...thread, seller: { id: access.sellerId, name: access.sellerName }, canManage: access.level === "manage" });
  } catch (error) {
    return serverError(request, "shared thread", error);
  }
}
