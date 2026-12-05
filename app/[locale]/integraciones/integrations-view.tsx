"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { AlertTriangle, Blocks, Check, ChevronDown, Copy, LoaderCircle, RefreshCw, Unplug, Server, Plus, X } from "lucide-react";
import { GoogleDriveConnect, GoogleFeatureCard } from "@/app/google-drive-connect";
import { WhatsAppConnectCard } from "@/app/whatsapp-connect";
import { ACTIVE_BUSINESS_EVENT } from "@/app/app-sidebar";
import { notifyMcpConnectionsChanged } from "@/lib/client/mcp-events";
import { findMcpMarketplaceItemByUrl } from "@/lib/mcp-marketplace";
import { MCP_LIST_URL, mcpSignal, toolState, useMcpConnections, type McpConnection, type McpConnectionsState, type McpScope } from "@/app/[locale]/conectores/marketplace/use-mcp-connections";
import type { Business } from "@/lib/workspace/types";
import { useIntegrationFlash } from "@/lib/client/integration-flash";
import { getSession } from "@/lib/client/session";
import "@/app/google-drive-connect.css";
import "./integrations-view.css";
import { useTeamAccess } from "@/app/team-access";

const notices = { connected: "noticeConnected", denied: "noticeDenied", error: "noticeError", not_configured: "notConfigured" } as const;

/**
 * Aviso del resultado del OAuth (flash cookie, una sola vez) + tarjetas de Google Drive, Gmail y WhatsApp.
 * `returnTo`: adónde vuelve el OAuth de Google (la página o Leadtita, cuando se abre como modal desde el chat).
 * "Apps conectadas" (MCP) solo en la página: el modal de Leadtita es para conectar canales.
 */
export function IntegrationsView({ returnTo = "/integraciones" }: { returnTo?: "/integraciones" | "/leadtita" }) {
  const t = useTranslations("integrations");
  const result = useIntegrationFlash("google")?.status ?? null;
  const key = result ? notices[result] : null;
  const { business, generation } = useActiveBusiness();
  return (
    <>
      {key && <p className="integrations-notice" role="status" data-tone={result === "connected" ? "ok" : "error"}>{t(key)}</p>}
      {returnTo === "/integraciones" && business && (
        <div className="mb-4 grid gap-1">
          <h2 data-testid="integrations-business" className="m-0 text-lg font-semibold text-(color:--ink)">{t("business.title", { name: business.name })}</h2>
          <p className="m-0 text-sm text-(color:--muted)">{t("business.note")}</p>
        </div>
      )}
      {/* key: al cambiar de negocio las tarjetas se remontan y piden su estado de nuevo (la primera carga no remonta). */}
      <div className="integrations-grid" key={generation}>
        <GoogleDriveConnect returnTo={returnTo} />
        <GoogleFeatureCard feature="gmail" returnTo={returnTo} />
        <WhatsAppConnectCard />
        {returnTo === "/integraciones" && <><CustomMcpCard businessId={business?.id ?? ""} businessName={business?.name ?? ""} /><ConnectedAppsCard /></>}
      </div>
    </>
  );
}

type CustomMcpConnection = McpConnection;
const CUSTOM_MCP_URL = MCP_LIST_URL;
const MARKETPLACE_CONNECT_URL = "/api/integrations/mcp-marketplace";

/** Administración de servidores MCP externos con su propio estado (un solo pedido). Para varias tarjetas en una página, usar `useMcpConnections` una vez y `CustomMcpPanel`. */
export function CustomMcpCard(props: { businessId: string; businessName: string; fixedScope?: McpScope; collapsibleForm?: boolean }) {
  const mcp = useMcpConnections();
  return <CustomMcpPanel {...props} mcp={mcp} />;
}

/** Tarjeta de servidores MCP sobre un estado compartido: no pide nada por su cuenta. Con `fixedScope` lista solo las conexiones de ese alcance. */
export function CustomMcpPanel({ mcp, businessId, businessName, fixedScope, collapsibleForm }: { mcp: McpConnectionsState; businessId: string; businessName: string; fixedScope?: McpScope; collapsibleForm?: boolean }) {
  const t = useTranslations("integrations.customMcp");
  const titleId = useId();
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
      const response = await fetch(CUSTOM_MCP_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mcpSignal() });
      const data = await response.json() as { connection?: CustomMcpConnection; authorizationUrl?: string; error?: string };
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

  async function disconnect(id: string) {
    setBusyId(id); setError(""); setNotice("");
    try {
      const response = await fetch(`${CUSTOM_MCP_URL}/${encodeURIComponent(id)}`, { method: "DELETE", signal: mcpSignal() });
      if (!response.ok) throw new Error(String(response.status));
      setConnections((current) => current.filter((item) => item.id !== id));
      notifyMcpConnectionsChanged();
      setConfirmId(""); setNotice(t("removed"));
    } catch { setError(t("removeError")); }
    finally { setBusyId(""); }
  }

  /** Vuelve a autorizar una conexión OAuth sin completar o vencida: la reemplaza (mismo patrón que el detalle del marketplace). */
  async function reconnect(connection: CustomMcpConnection) {
    setBusyId(connection.id); setError(""); setNotice("");
    let removed = false;
    try {
      const response = await fetch(`${CUSTOM_MCP_URL}/${encodeURIComponent(connection.id)}`, { method: "DELETE", signal: mcpSignal() });
      if (!response.ok && response.status !== 404) throw new Error(String(response.status));
      removed = true;
      const item = findMcpMarketplaceItemByUrl(connection.url);
      const body: Record<string, string> = item
        ? { id: item.id, scope: connection.scope }
        : { name: connection.name, url: connection.url, authMode: "oauth", scope: connection.scope };
      if (connection.scope === "business") body.businessId = business?.id ?? businessId;
      const created = await fetch(item ? MARKETPLACE_CONNECT_URL : CUSTOM_MCP_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: mcpSignal() });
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

  return (
    <section className="gdrive-card custom-mcp-card" aria-labelledby={titleId} aria-busy={status === "loading"}>
      <header className="gdrive-head">
        <span className="gdrive-logo" aria-hidden="true"><Server size={20} /></span>
        <div className="gdrive-head-text"><h2 id={titleId}>{t("title")}</h2><p>{t("description")}</p></div>
      </header>
      {status === "loading" && <p className="gdrive-state" role="status">{t("loading")}</p>}
      {shownError && <p className="gdrive-error" role="alert">{shownError}{status === "error" && <button type="button" className="gdrive-link" onClick={() => { setError(""); void refresh(); }}><RefreshCw size={14} aria-hidden="true" /> {t("retry")}</button>}</p>}
      {notice && <p className="apps-notice" role="status">{notice}</p>}
      {status === "ready" && !fixedScope && <label className="custom-mcp-scope">{t("scopeLabel")}<select value={scope} onChange={(event) => { setScope(event.target.value as McpScope); setToken(""); setClientId(""); setClientSecret(""); setError(""); }}>
        <option value="account">{t("accountScope")}</option>
        {business && <option value="business">{t("businessScope", { name: business.name || businessName || t("activeBusiness") })}</option>}
      </select></label>}
      {status === "ready" && !canAdd && <div className="custom-mcp-plan"><div className="custom-mcp-plan-copy">{(scope === "account" || business?.canManage) && <span className="custom-mcp-plan-status">{t("planInactive")}</span>}<p>{scope === "business" && !business?.canManage ? t("businessReadOnly") : t("planRequired")}</p></div>
        {(scope === "account" || business?.canManage) && <Link className="gdrive-primary" href="/planes">{t("viewPlans")}</Link>}
      </div>}
      {status === "ready" && connections.length === 0 && <p className="gdrive-state">{t("empty")}</p>}
      {status === "ready" && connections.length > 0 && <ul className="apps-list">
        {connections.map((connection) => {
          const unhealthy = toolState(connection) === "error";
          const working = busyId === connection.id;
          return <li className="apps-item" key={connection.id} data-testid={`custom-mcp-${connection.id}`} data-health={connection.status ?? "active"}>
            <div className="apps-item-head"><strong className="apps-item-name">{connection.name}</strong><span className="custom-mcp-mode">{t(`modes.${connection.authMode}`)}</span><span className="custom-mcp-mode">{t(connection.scope === "business" ? "businessTag" : "accountTag")}</span>
              {unhealthy && <span className="inline-flex items-center gap-1 rounded-full bg-[#fff6f5] px-2 py-0.5 text-[11px] font-bold text-[#8a1c12] ring-1 ring-[#f1c7c2]"><AlertTriangle size={12} aria-hidden="true" />{t(connection.status === "expired" ? "statusExpired" : "statusPending")}</span>}
            </div>
            <p className="custom-mcp-url">{connection.url}</p>
            {!connection.canManage ? <p className="gdrive-hint">{t("managedByOwner")}</p> : confirmId === connection.id ? <div className="gdrive-confirm" role="group" aria-label={t("disconnectTitle", { name: connection.name })}>
              <p>{t("disconnectBody", { name: connection.name })}</p><div>
                <button ref={confirmRef} type="button" className="gdrive-danger" disabled={Boolean(busyId)} onClick={() => void disconnect(connection.id)}>{working ? t("disconnecting") : t("disconnectConfirm")}</button>
                <button type="button" className="gdrive-secondary" disabled={Boolean(busyId)} onClick={() => setConfirmId("")}>{t("cancel")}</button>
              </div></div> : <div className="flex flex-wrap items-center gap-2">
              {unhealthy && connection.authMode === "oauth" && <button type="button" className="gdrive-primary" aria-label={t("reconnectTitle", { name: connection.name })} disabled={Boolean(busyId)} onClick={() => void reconnect(connection)}><RefreshCw size={14} aria-hidden="true" /> {working ? t("reconnecting") : t("reconnect")}</button>}
              <button type="button" className="gdrive-link gdrive-disconnect" aria-label={t("disconnectTitle", { name: connection.name })} disabled={Boolean(busyId)} onClick={() => setConfirmId(connection.id)}><Unplug size={14} aria-hidden="true" /> {t("disconnect")}</button>
            </div>}
          </li>;
        })}
      </ul>}
      {status === "ready" && canAdd && collapsibleForm && <button type="button" className="gdrive-secondary inline-flex items-center gap-2" aria-expanded={formOpen} aria-controls={`${titleId}-form`} onClick={() => setFormOpen((open) => !open)}>{formOpen ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}{formOpen ? t("cancel") : t("addTitle")}</button>}
      {status === "ready" && canAdd && (!collapsibleForm || formOpen) && <form id={`${titleId}-form`} className="custom-mcp-form" onSubmit={(event) => void addConnection(event)}>
        <h3>{t("addTitle")}</h3>
        <label>{t("nameLabel")}<input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" /></label>
        <label>{t("urlLabel")}<input required type="url" inputMode="url" placeholder="https://mcp.example.com/mcp" value={url} onChange={(event) => setUrl(event.target.value)} autoComplete="url" /></label>
        <p className="gdrive-hint">{t("httpsHint")}</p>
        <label>{t("authLabel")}<select value={authMode} onChange={(event) => setAuthMode(event.target.value as "none" | "token" | "oauth")}>
          <option value="none">{t("modes.none")}</option><option value="token">{t("modes.token")}</option><option value="oauth">{t("modes.oauth")}</option>
        </select></label>
        {authMode === "token" && <label>{t("tokenLabel")}<input required type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="new-password" /></label>}
        {authMode === "oauth" && <details className="group rounded-[10px] border border-(--ash-200) p-3" data-testid="oauth-details">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md text-xs font-semibold text-(--ash-700) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950) [&::-webkit-details-marker]:hidden">
            {t("oauthCredentials")}<ChevronDown size={16} aria-hidden="true" className="transition-transform group-open:rotate-180" />
          </summary>
          <div className="mt-2.5 grid gap-2.5">
          <p className="gdrive-hint">{t("oauthAuto")}</p>
          <label>{t("clientIdLabel")}<input value={clientId} onChange={(event) => setClientId(event.target.value)} autoComplete="off" /></label>
          <label>{t("clientSecretLabel")}<input type="password" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} autoComplete="new-password" /></label>
          </div>
        </details>}
        <button type="submit" className="gdrive-primary" disabled={busy}>{busy ? t("saving") : t("add")}</button>
      </form>}
    </section>
  );
}

/** Negocio activo (GET /api/businesses); se vuelve a pedir con ACTIVE_BUSINESS_EVENT. `generation` sube solo cuando cambia. Los errores se ignoran. */
export function useActiveBusiness() {
  const [state, setState] = useState<{ business: Business | null; generation: number }>({ business: null, generation: 0 });
  useEffect(() => {
    let seq = 0;
    let alive = true;
    const load = () => {
      const current = ++seq;
      fetch("/api/businesses", { cache: "no-store", signal: mcpSignal() })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
        .then((payload: { businesses?: Business[]; activeId?: string }) => {
          // Solo la respuesta más reciente: un pedido viejo nunca pisa uno nuevo.
          if (!alive || current !== seq) return;
          const list = payload.businesses ?? [];
          const next = list.find((item) => item.id === payload.activeId) ?? list[0] ?? null;
          setState((prev) => ({ business: next, generation: prev.business && prev.business.id !== next?.id ? prev.generation + 1 : prev.generation }));
        })
        .catch(() => {});
    };
    load();
    window.addEventListener(ACTIVE_BUSINESS_EVENT, load);
    return () => { alive = false; window.removeEventListener(ACTIVE_BUSINESS_EVENT, load); };
  }, []);
  return state;
}

type Grant = { id: string; clientName: string; scopes: string[]; createdAt: string; lastUsedAt: string | null };
type AppsStatus = "loading" | "hidden" | "ready" | "error";

const GRANTS_URL = "/api/oauth/grants";
const SCOPE_ORDER = ["read", "write", "credits", "send"] as const;

/** Apps conectadas por OAuth (claude.ai, ChatGPT…): lista, desconectar con confirmación inline y cómo conectar. Solo con sesión. */
export function ConnectedAppsCard() {
  const t = useTranslations("integrations.apps");
  const { canManageBusiness } = useTeamAccess();
  const format = useFormatter();
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<AppsStatus>("loading");
  const [grants, setGrants] = useState<Grant[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");
    try {
      // Session and grants in parallel: signed-out users never see the card.
      const [session, response] = await Promise.all([getSession(), fetch(GRANTS_URL, { cache: "no-store", signal: mcpSignal() })]);
      if (!session.user || response.status === 401) return setStatus("hidden");
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json() as { items?: Grant[] };
      setGrants(Array.isArray(data.items) ? data.items : []);
      setStatus("ready");
    } catch {
      setError(t("loadError"));
      setStatus("error");
    }
  }, [t]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de las apps
  useEffect(() => { void load(); }, [load]);
  // Keyboard users land on the confirm action when the inline confirmation opens.
  useEffect(() => { if (confirmId) confirmRef.current?.focus(); }, [confirmId]);

  async function disconnect(grant: Grant) {
    setBusyId(grant.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch(GRANTS_URL, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: grant.id }), signal: mcpSignal() });
      if (!response.ok) throw new Error(String(response.status));
      setGrants((current) => current.filter((item) => item.id !== grant.id));
      setConfirmId("");
      setNotice(t("disconnected", { client: grant.clientName }));
      headingRef.current?.focus();
    } catch {
      setError(t("disconnectError"));
    } finally {
      setBusyId("");
    }
  }

  if (status === "hidden") return null;

  const formatDate = (value: string | null) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? format.dateTime(date, { dateStyle: "medium" }) : null;
  };

  return (
    <section className="gdrive-card apps-card" aria-labelledby={titleId} aria-busy={status === "loading"}>
      <header className="gdrive-head">
        <span className="gdrive-logo" aria-hidden="true"><Blocks size={20} /></span>
        <div className="gdrive-head-text">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>{t("title")}</h2>
          <p>{t("description")}</p>
        </div>
      </header>

      {status === "loading" && <p className="gdrive-state" role="status"><LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> {t("loading")}</p>}
      {error && (
        <p className="gdrive-error" role="alert">
          {error}
          {status === "error" && <button type="button" className="gdrive-link" onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> {t("retry")}</button>}
        </p>
      )}
      <p className="apps-notice" role="status">{notice}</p>

      {status === "ready" && grants.length > 0 && (
        <ul className="apps-list">
          {grants.map((grant) => {
            const scopes = SCOPE_ORDER.filter((scope) => grant.scopes?.includes(scope));
            const connected = formatDate(grant.createdAt);
            const lastUsed = formatDate(grant.lastUsedAt);
            const busy = busyId === grant.id;
            return (
              <li key={grant.id} className="apps-item">
                <div className="apps-item-head">
                  <strong className="apps-item-name">{grant.clientName}</strong>
                  {scopes.length > 0 && (
                    <ul className="apps-scopes" aria-label={t("scopesLabel")}>
                      {scopes.map((scope) => <li key={scope}>{t(`scopes.${scope}`)}</li>)}
                    </ul>
                  )}
                </div>
                <p className="apps-item-meta">
                  {connected && <span>{t("connectedAt", { date: connected })}</span>}
                  <span>{lastUsed ? t("lastUsed", { date: lastUsed }) : t("neverUsed")}</span>
                </p>
                {!canManageBusiness ? null : confirmId === grant.id ? (
                  <div className="gdrive-confirm" role="group" aria-label={t("disconnectTitle", { client: grant.clientName })}>
                    <p>{t("disconnectBody", { client: grant.clientName })}</p>
                    <div>
                      <button ref={confirmRef} type="button" className="gdrive-danger" disabled={busy} onClick={() => void disconnect(grant)}>{busy ? t("disconnecting") : t("disconnectConfirm")}</button>
                      <button type="button" className="gdrive-secondary" disabled={busy} onClick={() => setConfirmId("")}>{t("cancel")}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className="gdrive-link gdrive-disconnect" aria-label={t("disconnectTitle", { client: grant.clientName })} disabled={Boolean(busyId)} onClick={() => setConfirmId(grant.id)}>
                    <Unplug size={14} aria-hidden="true" /> {t("disconnect")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {status === "ready" && (grants.length === 0 ? (
        <>
          <p className="gdrive-state">{t("empty")}</p>
          <ConnectHowTo />
        </>
      ) : (
        <details className="apps-howto">
          <summary>{t("howTo")}</summary>
          <ConnectHowTo />
        </details>
      ))}
    </section>
  );
}

/** URL del conector MCP (origen calculado en el cliente) + pasos cortos para claude.ai y ChatGPT. */
function ConnectHowTo() {
  const t = useTranslations("integrations.apps");
  const [copy, setCopy] = useState<"" | "copied" | "error">("");
  // Only rendered after the client-side load, so `window` is available.
  const url = `${window.location.origin}/api/mcp`;

  useEffect(() => {
    if (copy !== "copied") return;
    const timer = window.setTimeout(() => setCopy(""), 2000);
    return () => window.clearTimeout(timer);
  }, [copy]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch {
      setCopy("error");
    }
  }

  return (
    <div className="apps-connect">
      <div className="apps-url">
        <span className="apps-url-label">{t("urlLabel")}</span>
        <div className="apps-url-row">
          <code>{url}</code>
          <button type="button" className="gdrive-secondary" onClick={() => void copyUrl()}>
            {copy === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copy === "copied" ? t("copied") : t("copy")}
          </button>
        </div>
        <p className="gdrive-hint" role="status">{copy === "error" ? t("copyError") : ""}</p>
      </div>
      <ol className="apps-steps">
        <li>{t("claude")}</li>
        <li>{t("chatgpt")}</li>
      </ol>
    </div>
  );
}
