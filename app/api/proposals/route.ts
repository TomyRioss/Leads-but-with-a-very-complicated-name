import { connection } from "next/server";
import { json, withUser } from "@/lib/server/workspace/http";
import { isRecordId } from "@/lib/server/workspace/mapping";
import { decodeCursor, listProposalFeed, normalizeQuery } from "@/lib/server/proposals-feed";

export async function GET(request: Request) {
  await connection();
  return withUser(request, "proposals list", async (user) => {
    const params = new URL(request.url).searchParams;
    const campaignId = params.get("campaign") ?? undefined;
    const businessId = params.get("business") ?? undefined;
    const token = params.get("cursor");
    const cursor = token ? decodeCursor(token) : null;
    if ((campaignId !== undefined && !isRecordId(campaignId)) || (businessId !== undefined && !isRecordId(businessId)) || (token && !cursor)) return json({ error: "invalid_request" }, 400);
    const q = normalizeQuery(params.get("q")) || undefined;
    return json(await listProposalFeed(user.id, { campaignId, businessId, q }, cursor));
  });
}
