import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { completeCustomMcpOAuth, customMcpOAuthLocale, customMcpOAuthReturn } from "@/lib/server/mcp/custom-oauth";

function returnTo(status: "connected" | "error", locale: "es" | "en" = "es", page = "integraciones") {
  const configured = process.env.APP_URL?.trim() || (process.env.VERCEL ? "https://leadta.app" : "http://localhost:3000");
  const origin = new URL(configured);
  if (origin.protocol !== "https:" && origin.hostname !== "localhost" && origin.hostname !== "127.0.0.1") throw new Error("APP_URL must use HTTPS.");
  const response = NextResponse.redirect(new URL(`${locale === "en" ? "/en" : ""}/${page}?customMcp=${status}`, origin));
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
  const code = params.get("code") ?? "";
  if (state.length > 2000 || code.length > 4000 || params.has("error") || !state || !code) return returnTo("error", locale, page);
  try {
    const connected = await completeCustomMcpOAuth({ actorId: user.id, state, code, ...(params.get("iss") ? { iss: params.get("iss") as string } : {}) });
    return returnTo(connected ? "connected" : "error", locale, page);
  } catch (error) {
    console.error("Custom MCP OAuth callback failed", error instanceof Error ? error.name : "unknown");
    return returnTo("error", locale, page);
  }
}
