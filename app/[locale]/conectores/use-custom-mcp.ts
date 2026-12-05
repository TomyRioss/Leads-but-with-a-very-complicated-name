"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ACTIVE_BUSINESS_EVENT } from "@/app/app-sidebar";
import { notifyMcpConnectionsChanged } from "@/lib/client/mcp-events";
import { findMcpMarketplaceItemByUrl } from "@/lib/mcp-marketplace";
import { MCP_LIST_URL, mcpSignal, type McpConnection, type McpConnectionsState, type McpScope } from "./marketplace/use-mcp-connections";

const MARKETPLACE_CONNECT_URL = "/api/integrations/mcp-marketplace";

/**
 * Estado y acciones de los servidores MCP personalizados (agregar, desconectar, reconectar) sobre un estado compartido.
 * Lo usan la tarjeta de /integraciones y la lista de /conectores: la UI cambia, el flujo y la API son los mismos.
 */
export function useCustomMcp({ mcp, businessId, fixedScope }: { mcp: McpConnectionsState; businessId: string; fixedScope?: McpScope }) {
  const t = useTranslations("integrations.customMcp");
  const { hasPlan: hasActivePlan, business, connections: allConnections, setConnections, refresh } = mcp;
  const [pickedScope, setScope] = useState<McpScope>("account");
  const scope = fixedScope ?? pickedScope;
  const connections = fixedScope ? allConnections.filter((connection) => connection.scope === fixedScope) : allConnections;
  // El negocio activo cambió respecto del que muestra esta pantalla: se resuelve solo cuando ambos se actualizan.
  const mismatch = Boolean(businessId && business?.id && business.id !== businessId);
  const status = mismatch ? "error" : mcp.load;
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [authMode, setAuthMode] = useState<"none" | "token" | "oauth">("none");
  const [token, setToken] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  /** Conexión con un formulario inline abierto (renombrar o cambiar logo). */
  const [editing, setEditing] = useState<{ id: string; kind: "rename" | "logo" } | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const epoch = useRef(0);
  const canAdd = scope === "account" ? hasActivePlan : Boolean(business?.canManage && business.hasActivePlan);
  const shownError = error || (status === "error" ? (mismatch ? t("businessChanged") : t("loadError")) : "");

  useEffect(() => {
    const reset = () => { ++epoch.current; setName(""); setUrl(""); setToken(""); setClientId(""); setClientSecret(""); setScope("account"); };
    window.addEventListener(ACTIVE_BUSINESS_EVENT, reset);
    return () => window.removeEventListener(ACTIVE_BUSINESS_EVENT, reset);
  }, []);
  useEffect(() => { if (confirmId) confirmRef.current?.focus(); }, [confirmId]);
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("customMcp");
    if (result === "connected" || result === "error") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Consumo del resultado de OAuth de un solo uso.
      setNotice(t(result));
      const next = new URL(window.location.href);
      next.searchParams.delete("customMcp");
      window.history.replaceState(window.history.state, "", `${next.pathname}${next.search}${next.hash}`);
    }
  }, [t]);

  function changeScope(next: McpScope) { setScope(next); setToken(""); setClientId(""); setClientSecret(""); setError(""); }

  async function addConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    let parsedUrl: URL;
    try { parsedUrl = new URL(url); } catch { setError(t("httpsError")); return; }
    if (parsedUrl.protocol !== "https:") { setError(t("httpsError")); return; }
    const startedForBusiness = businessId;
    const startedAtEpoch = epoch.current;
    setBusy(true);
    try {
      const body: Record<string, string> = { name: name.trim(), url: parsedUrl.toString(), authMode, scope };
      if (scope === "business") body.businessId = startedForBusiness;
      if (authMode === "token") body.token = token;
      if (authMode === "oauth") {
        if (clientId.trim()) body.clientId = clientId.trim();
        if (clientSecret) body.clientSecret = clientSecret;
      }
      const response = await fetch(MCP_LIST_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mcpSignal() });
      const data = await response.json() as { connection?: McpConnection; authorizationUrl?: string; error?: string };
      if (startedAtEpoch !== epoch.current) return;
      if (!response.ok) {
        if (data.error === "plan_required") { void refresh(true); return; }
        if (data.error === "connection_limit") throw new Error("connection_limit");
        if (data.error === "registration_rejected") throw new Error("registration_rejected");
        throw new Error(String(response.status));
      }
      if (data.authorizationUrl) {
        const target = new URL(data.authorizationUrl, window.location.origin);
        if (target.protocol !== "https:") throw new Error("unsafe_url");
        window.location.assign(target.href);
        return;
      }
      if (!data.connection) throw new Error("invalid_response");
      setConnections((current) => [data.connection!, ...current]);
      notifyMcpConnectionsChanged();
      setName(""); setUrl(""); setToken(""); setClientId(""); setClientSecret(""); setAuthMode("none");
      setNotice(t("added")); setFormOpen(false);
    } catch (failure) {
      setError(failure instanceof Error && failure.message === "connection_limit" ? t("connectionLimit") : failure instanceof Error && failure.message === "registration_rejected" ? t("registrationRejected") : t("saveError"));
    } finally { setBusy(false); }
  }

  async function disconnect(id: string, doneNotice = "removed") {
    setBusyId(id); setError(""); setNotice("");
    try {
      const response = await fetch(`${MCP_LIST_URL}/${encodeURIComponent(id)}`, { method: "DELETE", signal: mcpSignal() });
      if (!response.ok) throw new Error(String(response.status));
      setConnections((current) => current.filter((item) => item.id !== id));
      notifyMcpConnectionsChanged();
      setConfirmId(""); setNotice(t(doneNotice));
    } catch { setError(t("removeError")); }
    finally { setBusyId(""); }
  }

  /** Vuelve a autorizar una conexión OAuth sin completar o vencida: la reemplaza (mismo patrón que el detalle del marketplace). */
  async function reconnect(connection: McpConnection) {
    setBusyId(connection.id); setError(""); setNotice("");
    let removed = false;
    try {
      const response = await fetch(`${MCP_LIST_URL}/${encodeURIComponent(connection.id)}`, { method: "DELETE", signal: mcpSignal() });
      if (!response.ok && response.status !== 404) throw new Error(String(response.status));
      removed = true;
      const item = findMcpMarketplaceItemByUrl(connection.url);
      const body: Record<string, string> = item
        ? { id: item.id, scope: connection.scope }
        : { name: connection.name, url: connection.url, authMode: "oauth", scope: connection.scope };
      if (connection.scope === "business") body.businessId = business?.id ?? businessId;
      const created = await fetch(item ? MARKETPLACE_CONNECT_URL : MCP_LIST_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mcpSignal() });
      const data = await created.json().catch(() => ({})) as { authorizationUrl?: string };
      if (!created.ok || !data.authorizationUrl) throw new Error(String(created.status));
      const target = new URL(data.authorizationUrl, window.location.origin);
      if (target.protocol !== "https:") throw new Error("unsafe_url");
      window.location.assign(target.href);
    } catch {
      setError(t("reconnectError"));
      if (removed) notifyMcpConnectionsChanged();
    } finally { setBusyId(""); }
  }

  /** PATCH de una conexión (nombre, habilitada o logo). Devuelve el código de error o "" si salió bien. */
  async function updateConnection(id: string, body: { name?: string; enabled?: boolean; icon?: string | null }): Promise<string> {
    setBusyId(id); setError(""); setNotice("");
    try {
      const response = await fetch(`${MCP_LIST_URL}/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mcpSignal() });
      const data = await response.json().catch(() => ({})) as { name?: string; enabled?: boolean; updated?: string; error?: string };
      if (!response.ok) return data.error ?? String(response.status);
      setConnections((current) => current.map((item) => item.id === id ? { ...item, ...(data.name ? { name: data.name } : {}), ...(typeof data.enabled === "boolean" ? { enabled: data.enabled } : {}), ...(data.updated ? { updated: data.updated } : {}) } : item));
      notifyMcpConnectionsChanged();
      return "";
    } catch { return "network"; }
    finally { setBusyId(""); }
  }

  async function rename(connection: McpConnection, nextName: string) {
    const code = await updateConnection(connection.id, { name: nextName.trim() });
    if (code) { setError(t("manage.renameError")); return false; }
    setEditing(null); setNotice(t("manage.renamed"));
    return true;
  }

  async function setLogo(connection: McpConnection, icon: string | null) {
    const code = await updateConnection(connection.id, { icon });
    if (code) { setError(code === "icon_unavailable" ? t("manage.logoUnavailable") : t("manage.logoError")); return false; }
    setEditing(null); setNotice(icon ? t("manage.logoSaved") : t("manage.logoReset"));
    return true;
  }

  async function toggleEnabled(connection: McpConnection) {
    const next = connection.enabled === false;
    const code = await updateConnection(connection.id, { enabled: next });
    if (code) { setError(t("manage.toggleError")); return; }
    setNotice(t(next ? "manage.enabled" : "manage.disabled", { name: connection.name }));
  }

  /** Cierra la sesión OAuth: el servidor borra los tokens y la conexión queda en la lista como desconectada. */
  async function signOut(connection: McpConnection) {
    setBusyId(connection.id); setError(""); setNotice("");
    try {
      const response = await fetch(`${MCP_LIST_URL}/${encodeURIComponent(connection.id)}/disconnect`, { method: "POST", signal: mcpSignal() });
      if (!response.ok) throw new Error(String(response.status));
      setConnections((current) => current.map((item) => item.id === connection.id ? { ...item, status: "disconnected", account: undefined } : item));
      notifyMcpConnectionsChanged();
      setNotice(t("manage.signedOut", { name: connection.name }));
    } catch { setError(t("manage.signOutError")); }
    finally { setBusyId(""); }
  }

  /** Vuelve a iniciar el OAuth sobre la misma conexión; con `switchAccount` pide al proveedor elegir otra cuenta. */
  async function signIn(connection: McpConnection, switchAccount = false) {
    setBusyId(connection.id); setError(""); setNotice("");
    try {
      const response = await fetch(`${MCP_LIST_URL}/${encodeURIComponent(connection.id)}/reconnect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ switchAccount, returnTo: "conectores" }), signal: mcpSignal() });
      const data = await response.json().catch(() => ({})) as { authorizationUrl?: string };
      if (!response.ok || !data.authorizationUrl) throw new Error(String(response.status));
      const target = new URL(data.authorizationUrl, window.location.origin);
      if (target.protocol !== "https:") throw new Error("unsafe_url");
      window.location.assign(target.href);
    } catch { setError(t("manage.reauthError")); setBusyId(""); }
  }

  return {
    t, business, status, scope, changeScope, connections, canAdd, shownError, notice, setError, refresh,
    name, setName, url, setUrl, authMode, setAuthMode, token, setToken, clientId, setClientId, clientSecret, setClientSecret,
    busy, busyId, confirmId, setConfirmId, confirmRef, formOpen, setFormOpen, editing, setEditing,
    addConnection, disconnect, reconnect, rename, setLogo, toggleEnabled, signOut, signIn,
  };
}
