import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { abandonCustomMcpOAuth, completeCustomMcpOAuth, customMcpOAuthLocale, customMcpOAuthReturn, customMcpOAuthScope } from "@/lib/server/mcp/custom-oauth";

function returnTo(status: "connected" | "error", locale: "es" | "en" = "es", page = "integraciones", scope?: "account" | "business") {
  const configured = process.env.APP_URL?.trim() || (process.env.VERCEL ? "https://leadta.app" : "http://localhost:3000");
  const origin = new URL(configured);
  if (origin.protocol !== "https:" && origin.hostname !== "localhost" && origin.hostname !== "127.0.0.1") throw new Error("APP_URL must use HTTPS.");
  const response = NextResponse.redirect(new URL(`${locale === "en" ? "/en" : ""}/${page}?customMcp=${status}${status === "error" && scope ? `&customMcpScope=${scope}` : ""}`, origin));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(request: Request) {
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return returnTo("error");
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const locale = customMcpOAuthLocale(state);
  const page = customMcpOAuthReturn(state);
  const scope = customMcpOAuthScope(state);
  const code = params.get("code") ?? "";
  // Una conexión nueva cuyo OAuth no se completó (cancelado, error o abandonado) no queda registrada.
  const abandon = () => state.length <= 2000 ? abandonCustomMcpOAuth(user.id, state).catch(() => undefined) : Promise.resolve();
  if (state.length > 2000 || code.length > 4000 || params.has("error") || !state || !code) { await abandon(); return returnTo("error", locale, page, scope); }
  try {
    const connected = await completeCustomMcpOAuth({ actorId: user.id, state, code, ...(params.get("iss") ? { iss: params.get("iss") as string } : {}) });
    if (!connected) await abandon();
    return returnTo(connected ? "connected" : "error", locale, page, scope);
  } catch (error) {
    console.error("Custom MCP OAuth callback failed", error instanceof Error ? error.name : "unknown");
    await abandon();
    return returnTo("error", locale, page, scope);
  }
}
