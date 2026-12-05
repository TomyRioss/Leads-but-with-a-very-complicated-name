"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Plug, Plus, RefreshCw, Unplug } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { FOCUS, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { MCP_MARKETPLACE, findMcpMarketplaceItemByUrl } from "@/lib/mcp-marketplace";
import { McpLogo } from "./marketplace/mcp-logo";
import { toolState, type McpConnectionsState, type McpScope } from "./marketplace/use-mcp-connections";
import { useCustomMcp } from "./use-custom-mcp";
import { AddConnectorDialog } from "./add-connector-dialog";
import { ConnectorList, ConnectorRow, LogoBox, MenuItem, ROW_DANGER, ROW_BUTTON, ROW_PRIMARY, RowMenu } from "./connector-ui";

const SUGGESTED = MCP_MARKETPLACE.slice(0, 4);

/** Lista de servidores MCP de un alcance (cuenta o negocio) con el estilo del directorio de Claude: filas, estado, menú "…" y diálogo para agregar. */
export function CustomConnectorsPanel({ mcp, businessId, fixedScope }: { mcp: McpConnectionsState; businessId: string; fixedScope: McpScope }) {
  const tc = useTranslations("Connectors");
  const tm = useTranslations("McpMarketplace");
  const titleId = useId();
  const m = useCustomMcp({ mcp, businessId, fixedScope });
  const { t, business, status, connections, canAdd, shownError, notice, setError, refresh, busyId, confirmId, setConfirmId, confirmRef, setFormOpen, disconnect, reconnect } = m;

  return (
    <section aria-labelledby={titleId} aria-busy={status === "loading"} className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="m-0 text-lg font-bold tracking-tight text-(color:--ink)">{tc("serversHeading")}</h2>
          <p className="m-0 mt-0.5 text-[13px] text-(color:--muted)">{t("description")}</p>
        </div>
        {status === "ready" && canAdd && <button type="button" aria-haspopup="dialog" onClick={() => setFormOpen(true)} className={`${SECONDARY_BUTTON} min-h-10`}><Plus size={16} aria-hidden="true" />{t("addTitle")}</button>}
      </div>

      {status === "loading" && <p role="status" className="m-0 text-sm text-(color:--muted)">{t("loading")}</p>}
      {shownError && !m.formOpen && <p role="alert" className="m-0 flex flex-wrap items-center gap-3 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">
        <AlertTriangle size={16} aria-hidden="true" />{shownError}
        {status === "error" && <button type="button" onClick={() => { setError(""); void refresh(); }} className={`inline-flex items-center gap-1 rounded-md font-semibold underline underline-offset-2 ${FOCUS}`}><RefreshCw size={14} aria-hidden="true" />{t("retry")}</button>}
      </p>}
      {notice && <p role="status" className="m-0 rounded-lg border border-(color:--lime-dark) bg-(--ash-50) px-3 py-2 text-sm text-(color:--ink)">{notice}</p>}

      {status === "ready" && !canAdd && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-(color:--line) bg-(--ash-50) px-4 py-3">
          <div className="min-w-0 text-sm text-(color:--ash-700)">
            {(m.scope === "account" || business?.canManage) && <p className="m-0 mb-0.5 text-[11px] font-bold tracking-[0.08em] text-(color:--ink) uppercase">{t("planInactive")}</p>}
            <p className="m-0">{m.scope === "business" && !business?.canManage ? t("businessReadOnly") : t("planRequired")}</p>
          </div>
          {(m.scope === "account" || business?.canManage) && <Link href="/planes" className={`${PRIMARY_BUTTON} min-h-10`}>{t("viewPlans")}</Link>}
        </div>
      )}

      {status === "ready" && connections.length === 0 && (
        <div className="grid gap-4 rounded-xl border border-dashed border-(color:--line) px-5 py-6">
          <div className="flex items-start gap-3">
            <LogoBox Icon={Plug} />
            <div className="min-w-0">
              <p className="m-0 text-[15px] font-semibold text-(color:--ink)">{t("empty")}</p>
              <p className="m-0 mt-0.5 text-[13px] text-(color:--muted)">{tc("emptyHint")}</p>
            </div>
          </div>
          <div className="grid gap-2">
            <p className="m-0 text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase">{tc("suggested")}</p>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {SUGGESTED.map((item) => (
                <li key={item.id}>
                  <Link href={`/conectores/marketplace/${item.id}`} className={`inline-flex min-h-10 items-center gap-2 rounded-full border border-(color:--line) bg-(--paper) py-1 pr-3.5 pl-1.5 text-[13px] font-semibold text-(color:--ink) hover:bg-(--ash-50) ${FOCUS}`}>
                    <McpLogo item={item} size={28} />{item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {status === "ready" && connections.length > 0 && (
        <ConnectorList>
          {connections.map((connection) => {
            const unhealthy = toolState(connection) === "error";
            const working = busyId === connection.id;
            const item = findMcpMarketplaceItemByUrl(connection.url);
            const host = (() => { try { return new URL(connection.url).host; } catch { return connection.url; } })();
            const subtitle = item ? tm(`items.${item.id}.description`) : `${host} · ${t(`modes.${connection.authMode}`)}`;
            const confirming = confirmId === connection.id;
            return (
              <ConnectorRow key={connection.id} testId={`custom-mcp-${connection.id}`} health={connection.status ?? "active"}
                logo={item ? <McpLogo item={item} size={40} /> : <LogoBox Icon={Plug} />}
                name={connection.name} subtitle={subtitle}
                status={unhealthy ? <span className="inline-flex items-center gap-1 rounded-full bg-[#fff6f5] px-2 py-0.5 text-[11px] font-bold text-[#8a1c12] ring-1 ring-[#f1c7c2]"><AlertTriangle size={12} aria-hidden="true" />{t(connection.status === "expired" ? "statusExpired" : "statusPending")}</span> : null}
                actions={connection.canManage && !confirming ? <>
                  {unhealthy && connection.authMode === "oauth" && <button type="button" className={ROW_PRIMARY} aria-label={t("reconnectTitle", { name: connection.name })} disabled={Boolean(busyId)} onClick={() => void reconnect(connection)}><RefreshCw size={14} aria-hidden="true" />{working ? t("reconnecting") : t("reconnect")}</button>}
                  <RowMenu label={tc("moreActions", { name: connection.name })}>
                    {(close) => <MenuItem label={t("disconnectTitle", { name: connection.name })} disabled={Boolean(busyId)} onSelect={() => { close(); setConfirmId(connection.id); }}><Unplug size={15} aria-hidden="true" />{t("disconnect")}</MenuItem>}
                  </RowMenu>
                </> : null}
                below={!connection.canManage ? <p className="m-0 text-xs text-(color:--ash-700)">{t("managedByOwner")}</p> : confirming ? (
                  <div role="group" aria-label={t("disconnectTitle", { name: connection.name })} className="grid gap-2.5 rounded-lg border border-(color:--line) bg-(--ash-50) p-3">
                    <p className="m-0 text-sm text-(color:--ink)">{t("disconnectBody", { name: connection.name })}</p>
                    <div className="flex flex-wrap gap-2">
                      <button ref={confirmRef} type="button" className={ROW_DANGER} disabled={Boolean(busyId)} onClick={() => void disconnect(connection.id)}>{working ? t("disconnecting") : t("disconnectConfirm")}</button>
                      <button type="button" className={ROW_BUTTON} disabled={Boolean(busyId)} onClick={() => setConfirmId("")}>{t("cancel")}</button>
                    </div>
                  </div>
                ) : null}
              />
            );
          })}
        </ConnectorList>
      )}

      <AddConnectorDialog m={m} titleId={titleId} />
    </section>
  );
}
