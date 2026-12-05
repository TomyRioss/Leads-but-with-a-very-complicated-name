"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { mcpSignal, type McpScope } from "./use-mcp-connections";

export type McpRemoteTool = { name: string; description?: string; readOnly: boolean };
export type McpToolsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; reason: "unavailable" | "rate_limited" }
  | { status: "ready"; tools: McpRemoteTool[]; restricted: boolean; truncated: boolean };

const isTool = (value: unknown): value is McpRemoteTool => {
  const tool = value as Partial<McpRemoteTool> | null;
  return Boolean(tool) && typeof tool?.name === "string" && tool.name.length > 0 && typeof tool.readOnly === "boolean" && (tool.description === undefined || typeof tool.description === "string");
};

/**
 * Herramientas reales de una conexión del catálogo (GET /api/integrations/mcp-marketplace/[id]/tools). Solo lectura: el servidor
 * lista con su caché y su plazo propio; acá solo se descartan respuestas viejas y se corta la espera.
 */
export function useMcpTools(itemId: string, scope: McpScope | null, businessId: string | undefined, connectionId: string | undefined) {
  const [state, setState] = useState<McpToolsState>({ status: "idle" });
  const seq = useRef(0);

  const load = useCallback(async (fresh = false) => {
    const current = ++seq.current;
    if (!scope || !connectionId) { setState({ status: "idle" }); return; }
    setState({ status: "loading" });
    try {
      const params = new URLSearchParams({ scope });
      if (scope === "business" && businessId) params.set("businessId", businessId);
      if (fresh) params.set("refresh", "1");
      const response = await fetch(`/api/integrations/mcp-marketplace/${encodeURIComponent(itemId)}/tools?${params}`, { cache: "no-store", signal: mcpSignal() });
      if (current !== seq.current) return;
      if (!response.ok) { setState({ status: "error", reason: response.status === 429 ? "rate_limited" : "unavailable" }); return; }
      const data = await response.json() as { tools?: unknown; restricted?: unknown; truncated?: unknown };
      if (current !== seq.current) return;
      if (!Array.isArray(data.tools) || !data.tools.every(isTool)) { setState({ status: "error", reason: "unavailable" }); return; }
      setState({ status: "ready", tools: data.tools, restricted: data.restricted === true, truncated: data.truncated === true });
    } catch {
      if (current === seq.current) setState({ status: "error", reason: "unavailable" });
    }
  }, [itemId, scope, businessId, connectionId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- Carga del estado remoto al montar o al cambiar de conexión.
  useEffect(() => { void load(); return () => { seq.current += 1; }; }, [load]);

  return { state, retry: () => void load(true) };
}
