"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ACTIVE_BUSINESS_EVENT } from "@/app/app-sidebar";
import { MCP_CONNECTIONS_EVENT } from "@/lib/client/mcp-events";
import { findMcpMarketplaceItemByUrl } from "@/lib/mcp-marketplace";

export type McpScope = "account" | "business";
export type McpConnection = { id: string; name: string; url: string; authMode: "none" | "token" | "oauth"; scope: McpScope; canManage: boolean; enabled?: boolean; status?: "active" | "pending" | "expired" | "disconnected"; account?: string; updated?: string };
export type McpBusiness = { id: string; name?: string; canManage: boolean; hasActivePlan: boolean } | null;
export type McpLoad = "loading" | "ready" | "error";

export const MCP_LIST_URL = "/api/integrations/custom-mcp";
/** Tope de espera de todos los pedidos de esta UI: sin respuesta, el estado pasa a error y se puede reintentar. */
export const MCP_FETCH_TIMEOUT_MS = 15_000;
export const mcpSignal = () => AbortSignal.timeout(MCP_FETCH_TIMEOUT_MS);

/** Estado visible de una herramienta del catálogo en un alcance. */
export type McpToolState = "idle" | "connected" | "error";
export const toolConnection = (connections: McpConnection[], itemId: string, scope: McpScope) =>
  connections.find((connection) => connection.scope === scope && findMcpMarketplaceItemByUrl(connection.url)?.id === itemId);
export const toolState = (connection: McpConnection | undefined): McpToolState => !connection ? "idle" : (connection.status ?? "active") === "active" ? "connected" : "error";

/** Conexiones MCP (cuenta + negocio activo) desde la misma API que "MCP personalizados". Recarga ante cambios de conexión (en silencio) o de negocio. */
export function useMcpConnections() {
  const [load, setLoad] = useState<McpLoad>("loading");
  const [hasPlan, setHasPlan] = useState(false);
  const [business, setBusiness] = useState<McpBusiness>(null);
  const [connections, setConnections] = useState<McpConnection[]>([]);
  const seq = useRef(0);

  const refresh = useCallback(async (silent = false) => {
    const current = ++seq.current;
    if (!silent) setLoad("loading");
    try {
      const response = await fetch(MCP_LIST_URL, { cache: "no-store", signal: mcpSignal() });
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json() as { hasActivePlan?: boolean; connections?: McpConnection[]; business?: McpBusiness };
      if (current !== seq.current) return;
      setHasPlan(Boolean(data.hasActivePlan));
      setConnections(Array.isArray(data.connections) ? data.connections : []);
      setBusiness(data.business ?? null);
      setLoad("ready");
    } catch {
      // Un refresco silencioso no pisa datos buenos, pero si la carga inicial seguía en curso no puede quedar colgada.
      if (current === seq.current) setLoad((previous) => (!silent || previous === "loading" ? "error" : previous));
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- Carga del estado remoto al montar.
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const quiet = () => void refresh(true);
    const full = () => void refresh();
    window.addEventListener(MCP_CONNECTIONS_EVENT, quiet);
    window.addEventListener(ACTIVE_BUSINESS_EVENT, full);
    return () => { window.removeEventListener(MCP_CONNECTIONS_EVENT, quiet); window.removeEventListener(ACTIVE_BUSINESS_EVENT, full); };
  }, [refresh]);

  return { load, hasPlan, business, connections, setConnections, refresh };
}

export type McpConnectionsState = ReturnType<typeof useMcpConnections>;
