import type { AuthInfo } from "@modelcontextprotocol/server";
import { verifyMcpAccessToken } from "@/lib/server/mcp/oauth";

/** Requests whose token check failed on infrastructure (PocketBase down), not on the token: app/api/mcp answers 503 instead of 401. */
export const mcpAuthUnavailable = new WeakSet<Request>();

/** Maps a verified bearer token to AuthInfo (userId, grantId and businessId in `extra`; businessId "" = legacy grant bound to the active business); undefined = 401, or 503 when the request is in mcpAuthUnavailable. */
export async function verifyMcpRequest(request: Request, token?: string): Promise<AuthInfo | undefined> {
  if (!token) return undefined;
  let grant: Awaited<ReturnType<typeof verifyMcpAccessToken>>;
  try {
    grant = await verifyMcpAccessToken(token);
  } catch (error) {
    // A 401 makes clients throw the connection away and force a new authorization; a PocketBase outage must stay retryable.
    console.error("MCP token verification unavailable", error instanceof Error ? error.name : "unknown");
    mcpAuthUnavailable.add(request);
    return undefined;
  }
  if (!grant) return undefined;
  return { token, clientId: grant.clientId, scopes: grant.scopes, extra: { userId: grant.userId, grantId: grant.grantId, clientName: grant.clientName, businessId: grant.businessId } };
}
