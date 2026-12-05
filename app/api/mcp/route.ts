import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { mcpAuthUnavailable, verifyMcpRequest } from "@/lib/server/mcp/auth";
import { MCP_INSTRUCTIONS, registerMcpTools } from "@/lib/server/mcp/server";

// confirm_change runs confirmed lead searches, which take up to 300 s.
export const maxDuration = 300;

const authed = withMcpAuth(
  createMcpHandler(registerMcpTools, { serverInfo: { name: "leadta", version: "1.0.0" }, instructions: MCP_INSTRUCTIONS }),
  verifyMcpRequest,
  { required: true, resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp" },
);

/** Invalid token: 401 challenge from withMcpAuth. Token check could not run (PocketBase down): 503, so clients retry instead of reauthorizing. */
async function handler(request: Request) {
  const response = await authed(request);
  if (!mcpAuthUnavailable.has(request)) return response;
  return Response.json({ error: "temporarily_unavailable" }, { status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" } });
}

export { handler as GET, handler as POST, handler as DELETE };
