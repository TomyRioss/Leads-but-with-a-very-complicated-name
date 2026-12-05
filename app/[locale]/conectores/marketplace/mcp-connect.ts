import { mcpSignal, type McpScope } from "./use-mcp-connections";

export const CONNECT_URL = "/api/integrations/mcp-marketplace";
/** Clave de `McpMarketplace.errors.*` o `plan_required` (el plan se revisa de nuevo). */
export type McpConnectFailure = "limit" | "registration" | "oauth" | "already" | "business" | "generic" | "plan_required";

const FAILURES: Record<string, McpConnectFailure> = { connection_limit: "limit", registration_rejected: "registration", oauth_unavailable: "oauth", already_connected: "already", business_changed: "business", plan_required: "plan_required" };

/** Pide la URL de autorización de una herramienta del catálogo. Devuelve la falla o `null` si ya redirigió al proveedor. */
export async function startMcpConnect(id: string, scope: McpScope, businessId?: string): Promise<McpConnectFailure | null> {
  try {
    const body: Record<string, string> = { id, scope };
    if (scope === "business" && businessId) body.businessId = businessId;
    const response = await fetch(CONNECT_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mcpSignal() });
    const data = await response.json().catch(() => ({})) as { authorizationUrl?: string; error?: string };
    if (!response.ok) return FAILURES[data.error ?? ""] ?? "generic";
    if (!data.authorizationUrl) return "generic";
    const target = new URL(data.authorizationUrl, window.location.origin);
    if (target.protocol !== "https:") return "generic";
    window.location.assign(target.href);
    return null;
  } catch { return "generic"; }
}
