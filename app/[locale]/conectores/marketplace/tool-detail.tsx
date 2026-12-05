"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, ArrowLeft, Building2, Check, ExternalLink, LoaderCircle, Plus, RefreshCw, ShieldCheck, Unplug, UserRound } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { FOCUS, LABEL, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { MCP_CONNECTION_LIMIT, type McpMarketplaceItem } from "@/lib/mcp-marketplace";
import { notifyMcpConnectionsChanged } from "@/lib/client/mcp-events";
import { McpLogo } from "./mcp-logo";
import { ToolsSection } from "./tools-section";
import { MCP_LIST_URL, mcpSignal, toolConnection, toolState, useMcpConnections, type McpConnection, type McpScope } from "./use-mcp-connections";

const CONNECT_URL = "/api/integrations/mcp-marketplace";

/** /conectores/marketplace/[herramienta]: descripción, qué puede hacer Leadtita y conexión por alcance (cuenta / negocio activo). */
export function ToolDetail({ item }: { item: McpMarketplaceItem }) {
  const t = useTranslations("McpMarketplace");
  const { load, hasPlan, business, connections, refresh } = useMcpConnections();
  const [busy, setBusy] = useState<McpScope | "">("");
  const [confirm, setConfirm] = useState<McpScope | "">("");
  const [failures, setFailures] = useState<Partial<Record<McpScope, string>>>({});
  const [notice, setNotice] = useState("");
  const [oauth, setOauth] = useState<"connected" | "error" | null>(null);
  const [oauthScope, setOauthScope] = useState<McpScope | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const capabilities = t.raw(`items.${item.id}.capabilities`) as string[];

  useEffect(() => { if (confirm) confirmRef.current?.focus(); }, [confirm]);
  useEffect(() => {
    // Resultado de un solo uso del OAuth al volver del proveedor.
    const params = new URLSearchParams(window.location.search);
    const result = params.get("customMcp");
    if (result !== "connected" && result !== "error") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Consumo del resultado de OAuth de un solo uso.
    setOauth(result);
    const failedScope = params.get("customMcpScope");
    setOauthScope(failedScope === "account" || failedScope === "business" ? failedScope : null);
    params.delete("customMcpScope");
    params.delete("customMcp");
    const search = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
  }, []);

  const scopes: McpScope[] = business ? ["account", "business"] : ["account"];
  const canManage = (scope: McpScope) => scope === "account" ? hasPlan : Boolean(business?.canManage && business.hasActivePlan);
  const used = (scope: McpScope) => connections.filter((connection) => connection.scope === scope).length;
  const setFailure = (scope: McpScope, key: string | null) => setFailures((current) => { const next = { ...current }; if (key) next[scope] = key; else delete next[scope]; return next; });

  async function connect(scope: McpScope) {
    setFailure(scope, null); setNotice(""); setOauth(null); setBusy(scope);
    try {
      const body: Record<string, string> = { id: item.id, scope };
      if (scope === "business" && business) body.businessId = business.id;
      const response = await fetch(CONNECT_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mcpSignal() });
      const data = await response.json().catch(() => ({})) as { authorizationUrl?: string; error?: string };
      if (!response.ok) {
        setFailure(scope, data.error === "connection_limit" ? "limit" : data.error === "registration_rejected" ? "registration" : data.error === "oauth_unavailable" ? "oauth" : data.error === "already_connected" ? "already" : data.error === "business_changed" ? "business" : "generic");
        if (data.error === "already_connected") notifyMcpConnectionsChanged();
        if (data.error === "plan_required") void refresh(true);
        return;
      }
      if (!data.authorizationUrl) throw new Error("invalid_response");
      const target = new URL(data.authorizationUrl, window.location.origin);
      if (target.protocol !== "https:") throw new Error("unsafe_url");
      window.location.assign(target.href);
    } catch { setFailure(scope, "generic"); }
    finally { setBusy(""); }
  }

  async function disconnect(scope: McpScope, connection: McpConnection, thenReconnect = false) {
    setFailure(scope, null); setNotice(""); setOauth(null); setBusy(scope);
    try {
      const response = await fetch(`${MCP_LIST_URL}/${encodeURIComponent(connection.id)}`, { method: "DELETE", signal: mcpSignal() });
      if (!response.ok && response.status !== 404) throw new Error(String(response.status));
      setConfirm("");
      notifyMcpConnectionsChanged();
      if (thenReconnect) { setBusy(""); await connect(scope); return; }
      setNotice(t("disconnected"));
    } catch { setFailure(scope, "remove"); }
    finally { setBusy(""); }
  }

  return (
    <>
      <Link href="/conectores/marketplace" className={`mb-4 inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-(color:--ash-700) hover:text-(color:--ink) ${FOCUS}`}><ArrowLeft size={15} aria-hidden="true" />{t("backToMarketplace")}</Link>

      <header className="mb-8 flex flex-wrap items-start gap-x-5 gap-y-4">
        <McpLogo item={item} size={72} />
        <div className="min-w-0 flex-1 basis-64">
          <h1 id="tool-title" className="m-0 text-2xl font-bold tracking-tight text-(color:--ink) sm:text-3xl">{item.name}<span className="text-(color:--lime-dark)" aria-hidden="true">.</span></h1>
          <p className={`${LABEL} m-0 mt-1`}>{t(`categories.${item.category}`)}</p>
          <p className="m-0 mt-3 max-w-xl text-[15px] leading-relaxed text-(color:--ash-700)">{t(`items.${item.id}.description`)}</p>
          <a href={item.source} target="_blank" rel="noopener noreferrer" className={`mt-3 inline-flex w-fit items-center gap-1.5 rounded-md text-[13px] font-semibold text-(color:--ash-700) underline underline-offset-2 hover:text-(color:--ink) ${FOCUS}`}>{t("source", { name: item.name })}<ExternalLink size={13} aria-hidden="true" /></a>
        </div>
      </header>

      {oauth === "connected" && <p role="status" data-testid="mcp-oauth-result" data-tone={oauth} className="mb-4 rounded-lg border border-(color:--lime-dark) bg-(--ash-50) px-3 py-2 text-sm text-(color:--ink)">{t("connectedNotice")}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-(color:--lime-dark) bg-(--ash-50) px-3 py-2 text-sm text-(color:--ink)">{notice}</p>}
      {load === "error" && <p role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">
        <AlertTriangle size={16} aria-hidden="true" />{t("loadError")}
        <button type="button" onClick={() => void refresh()} className={`inline-flex items-center gap-1 rounded-md font-semibold underline underline-offset-2 ${FOCUS}`}><RefreshCw size={14} aria-hidden="true" />{t("retry")}</button>
      </p>}

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="grid gap-8">
        <section aria-labelledby="tool-about" className="grid gap-4">
          <h2 id="tool-about" className="m-0 text-lg font-bold tracking-tight text-(color:--ink)">{t("detailCapabilities")}</h2>
          <ul className="m-0 grid list-none divide-y divide-(color:--line) rounded-xl border border-(color:--line) bg-(--paper) p-0" data-testid="mcp-capabilities">
            {capabilities.map((capability) => (
              <li key={capability} className="flex items-start gap-3 px-4 py-3.5 text-sm text-(color:--ink) sm:px-5">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-(--lime)" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>{capability}
              </li>
            ))}
          </ul>
          <p className="m-0 flex items-start gap-2 text-xs text-(color:--muted)"><ShieldCheck size={15} aria-hidden="true" className="mt-px shrink-0" />{t("detailConfirm")}</p>
        </section>
        <ToolsSection item={item} load={load} business={business} connections={connections} />
        </div>

        <section aria-labelledby="tool-connect" className="grid gap-4 rounded-xl border border-(color:--line) bg-(--paper) p-5">
          <div><h2 id="tool-connect" className="m-0 mb-1 text-lg font-bold tracking-tight text-(color:--ink)">{t("detailAvailable")}</h2>
          <p className="m-0 text-xs text-(color:--muted)">{t("detailAuth", { name: item.name })}</p></div>
          {load === "loading" && <p role="status" className="m-0 flex items-center gap-2 text-sm text-(color:--muted)"><LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("loading")}</p>}
          {load !== "loading" && (
            <ul className="m-0 grid list-none gap-3 p-0">
              {scopes.map((scope) => {
                const connection = toolConnection(connections, item.id, scope);
                const base = toolState(connection);
                const failure = failures[scope];
                const state = failure && base === "idle" ? "error" : base;
                const health = connection?.status ?? "active";
                const allowed = canManage(scope);
                const atLimit = used(scope) >= MCP_CONNECTION_LIMIT;
                const working = busy === scope;
                // OAuth cancelado o fallido: no queda ninguna conexión; la tarjeta vuelve a "sin conectar" con el error y "+ Conectar".
                const oauthFailed = oauth === "error" && !connection && (oauthScope === null || oauthScope === scope);
                const Icon = scope === "account" ? UserRound : Building2;
                const label = scope === "account" ? t("scopeAccount") : t("scopeBusiness", { name: business?.name ?? "" });
                return (
                  <li key={scope} data-testid={`mcp-scope-${scope}`} data-state={state}
                    className={`grid gap-3 rounded-xl border p-4 ${state === "connected" ? "border-(color:--lime-dark) bg-(--ash-50)" : state === "error" || oauthFailed ? "border-[#f1c7c2]" : "border-(color:--line)"}`}>
                    <div className="flex items-start gap-2.5">
                      <Icon size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-(color:--ash-700)" />
                      <div className="min-w-0 flex-1">
                        <p className="m-0 text-sm font-bold text-(color:--ink)">{label}</p>
                        <p className="m-0 text-xs text-(color:--muted)">{scope === "account" ? t("scopeAccountNote") : t("scopeBusinessNote")}</p>
                      </div>
                      {state === "connected" && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-(--lime) px-2.5 py-1 text-[11px] font-bold text-(color:--ink)"><Check size={12} strokeWidth={3} aria-hidden="true" />{t("statusConnected")}</span>}
                      {state === "error" && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fff6f5] px-2.5 py-1 text-[11px] font-bold text-[#8a1c12] ring-1 ring-[#f1c7c2]"><AlertTriangle size={12} aria-hidden="true" />{t("statusError")}</span>}
                      {state === "idle" && <span className="shrink-0 rounded-full bg-(--ash-100) px-2.5 py-1 text-[11px] font-semibold text-(color:--ash-700)">{t("statusIdle")}</span>}
                    </div>

                    {oauthFailed && <p role="alert" data-testid={`mcp-oauth-error-${scope}`} className="m-0 text-xs font-medium text-[#8a1c12]">{t("authErrorNotice")}</p>}
                    {state === "error" && <p role="alert" className="m-0 text-xs font-medium text-[#8a1c12]">{failure ? t(`errors.${failure}`, { limit: MCP_CONNECTION_LIMIT }) : health === "expired" ? t("statusExpired") : t("statusPending")}</p>}
                    {!allowed && !connection && <p className="m-0 text-xs text-(color:--ash-700)">{scope === "business" && !business?.canManage ? t("businessReadOnly") : t("planRequired")}</p>}
                    {!allowed && !connection && (scope === "account" || business?.canManage) && <Link href="/planes" className={`${SECONDARY_BUTTON} min-h-10`}>{t("viewPlans")}</Link>}

                    {confirm === scope && connection ? (
                      <div role="group" aria-label={t("disconnectTitle", { name: item.name })} className="grid gap-2 rounded-lg border border-(color:--line) bg-(--ash-50) p-3">
                        <p className="m-0 text-sm text-(color:--ink)">{t("disconnectBody", { name: item.name })}</p>
                        <div className="flex flex-wrap gap-2">
                          <button ref={confirmRef} type="button" disabled={working} onClick={() => void disconnect(scope, connection)} className={`inline-flex min-h-10 items-center rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-4 text-sm font-semibold text-[#8a1c12] disabled:opacity-60 ${FOCUS}`}>{working ? t("disconnecting") : t("disconnectConfirm")}</button>
                          <button type="button" disabled={working} onClick={() => setConfirm("")} className={`${SECONDARY_BUTTON} min-h-10`}>{t("cancel")}</button>
                        </div>
                      </div>
                    ) : connection ? (
                      connection.canManage ? <div className="flex flex-wrap gap-2">
                        {state === "error" && <button type="button" disabled={working || !allowed} onClick={() => void disconnect(scope, connection, true)} className={`${PRIMARY_BUTTON} min-h-10 px-4`}>{working ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}{t("reconnect")}</button>}
                        <button type="button" aria-label={`${t("disconnect")} ${label}`} disabled={working} onClick={() => setConfirm(scope)} className={`${SECONDARY_BUTTON} min-h-10 px-4`}><Unplug size={14} aria-hidden="true" />{t("disconnect")}</button>
                      </div> : <p className="m-0 text-xs text-(color:--ash-700)">{t("businessReadOnly")}</p>
                    ) : allowed ? (
                      <button type="button" aria-label={`${t("connect")} ${item.name} · ${label}`} disabled={working || atLimit} onClick={() => void connect(scope)} className={`${PRIMARY_BUTTON} min-h-10 px-4`}>
                        {working ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Plus size={14} strokeWidth={2.5} aria-hidden="true" />}{working ? t("connecting") : t("connect")}
                      </button>
                    ) : null}
                    {allowed && atLimit && !connection && <p className="m-0 text-xs text-(color:--ash-700)">{t("errors.limit", { limit: MCP_CONNECTION_LIMIT })}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
