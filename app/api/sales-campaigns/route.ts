import { connection } from "next/server";
import { resolveListBusiness } from "@/lib/server/workspace/active";
import { json, withUser } from "@/lib/server/workspace/http";
import { isRecordId } from "@/lib/server/workspace/mapping";
import { listCampaigns } from "@/lib/server/workspace/repository";

// GET /api/sales-campaigns → { businessId, campaigns } del negocio ACTIVO ("" y lista vacía si no hay activo).
// ?business=<id> es solo un override validado: negocio vivo del usuario, si no 404 { error: "not_found" }; id malformado 400.
export async function GET(request: Request) {
  await connection();
  return withUser(request, "campaigns list", async (user) => {
    const override = new URL(request.url).searchParams.get("business");
    if (override !== null && !isRecordId(override)) return json({ error: "invalid_request" }, 400);
    const resolved = await resolveListBusiness(user.id, override);
    if ("invalid" in resolved) return json({ error: "not_found" }, 404);
    const campaigns = resolved.businessId ? await listCampaigns(user.id, resolved.businessId) : [];
    return json({ businessId: resolved.businessId, campaigns });
  });
}
