"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Image as ImageIcon, LogIn, LogOut, Pencil, Plug, Plus, Power, PowerOff, RefreshCw, Repeat, Trash2, Unplug } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { FOCUS, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { MCP_MARKETPLACE, findMcpMarketplaceItemByUrl } from "@/lib/mcp-marketplace";
import { McpLogo } from "./marketplace/mcp-logo";
import { MCP_LIST_URL, type McpConnectionsState, type McpScope } from "./marketplace/use-mcp-connections";
import { useCustomMcp } from "./use-custom-mcp";
import { AddConnectorDialog } from "./add-connector-dialog";
import { ConnectorIcon, ConnectorList, ConnectorRow, LogoBox, MenuItem, ROW_DANGER, ROW_BUTTON, ROW_PRIMARY, RowMenu } from "./connector-ui";
import { LogoForm, RenameForm } from "./custom-connector-forms";

const SUGGESTED = MCP_MARKETPLACE.slice(0, 4);

/** Lista de servidores MCP de un alcance (cuenta o negocio) con el estilo del directorio de Claude: filas, estado, menú "…" y diálogo para agregar. */
export function CustomConnectorsPanel({ mcp, businessId, fixedScope }: { mcp: McpConnectionsState; businessId: string; fixedScope: McpScope }) {
  const tc = useTranslations("Connectors");
  const tm = useTranslations("McpMarketplace");
  const titleId = useId();
  const m = useCustomMcp({ mcp, businessId, fixedScope });
  const { t, business, status, connections, canAdd, shownError, notice, setError, refresh, busyId, confirmId, setConfirmId, confirmRef, setFormOpen, disconnect, editing, setEditing, rename, setLogo, toggleEnabled, signOut, signIn } = m;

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
            const health = connection.status ?? "active";
            const unhealthy = health === "pending" || health === "expired";
            const disconnected = health === "disconnected";
            const disabled = connection.enabled === false;
            const oauth = connection.authMode === "oauth";
            const working = busyId === connection.id;
            const item = findMcpMarketplaceItemByUrl(connection.url);
            const host = (() => { try { return new URL(connection.url).host; } catch { return connection.url; } })();
            const subtitle = item ? tm(`items.${item.id}.description`) : `${host} · ${t(`modes.${connection.authMode}`)}`;
            const confirming = confirmId === connection.id;
            const editingHere = editing?.id === connection.id ? editing.kind : null;
            const iconSrc = `${MCP_LIST_URL}/${encodeURIComponent(connection.id)}/icon?v=${encodeURIComponent(connection.updated ?? "")}`;
            const badge = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold";
            return (
              <ConnectorRow key={connection.id} testId={`custom-mcp-${connection.id}`} health={health} enabled={!disabled}
                logo={item ? <McpLogo item={item} size={40} /> : <ConnectorIcon key={iconSrc} src={iconSrc} />}
                name={connection.name} subtitle={subtitle}
                status={unhealthy || disconnected || disabled || connection.account ? <>
                  {unhealthy && <span className={`${badge} bg-[#fff6f5] text-[#8a1c12] ring-1 ring-[#f1c7c2]`}><AlertTriangle size={12} aria-hidden="true" />{t(connection.status === "expired" ? "statusExpired" : "statusPending")}</span>}
                  {disconnected && <span className={`${badge} bg-(--ash-100) text-(color:--ash-700)`}><Unplug size={12} aria-hidden="true" />{t("manage.statusDisconnected")}</span>}
                  {disabled && <span className={`${badge} bg-(--ash-100) text-(color:--ash-700)`}><PowerOff size={12} aria-hidden="true" />{t("manage.statusDisabled")}</span>}
                  {connection.account && !disconnected && <span className="text-xs text-(color:--ash-700)">{t("manage.accountLine", { account: connection.account })}</span>}
                </> : null}
                actions={connection.canManage && !confirming ? <>
                  {(unhealthy || disconnected) && oauth && <button type="button" className={ROW_PRIMARY} aria-label={t(unhealthy ? "reconnectTitle" : "manage.connectTitle", { name: connection.name })} disabled={Boolean(busyId)} onClick={() => void signIn(connection)}>{unhealthy ? <RefreshCw size={14} aria-hidden="true" /> : <LogIn size={14} aria-hidden="true" />}{working ? t("manage.connecting") : t(unhealthy ? "reconnect" : "manage.connectNow")}</button>}
                  <RowMenu label={tc("moreActions", { name: connection.name })}>
                    {(close) => <>
                      <MenuItem disabled={Boolean(busyId)} onSelect={() => { close(); setConfirmId(""); setEditing({ id: connection.id, kind: "rename" }); }}><Pencil size={15} aria-hidden="true" />{t("manage.rename")}</MenuItem>
                      {!item && <MenuItem disabled={Boolean(busyId)} onSelect={() => { close(); setConfirmId(""); setEditing({ id: connection.id, kind: "logo" }); }}><ImageIcon size={15} aria-hidden="true" />{t("manage.logo")}</MenuItem>}
                      {oauth && (health === "active"
                        ? <>
                          <MenuItem disabled={Boolean(busyId)} onSelect={() => { close(); void signIn(connection, true); }}><Repeat size={15} aria-hidden="true" />{t("manage.switchAccount")}</MenuItem>
                          <MenuItem disabled={Boolean(busyId)} onSelect={() => { close(); void signOut(connection); }}><LogOut size={15} aria-hidden="true" />{t("manage.signOut")}</MenuItem>
                        </>
                        : <MenuItem disabled={Boolean(busyId)} onSelect={() => { close(); void signIn(connection, true); }}><LogIn size={15} aria-hidden="true" />{t("manage.signInAgain")}</MenuItem>)}
                      <MenuItem disabled={Boolean(busyId)} onSelect={() => { close(); void toggleEnabled(connection); }}>{disabled ? <Power size={15} aria-hidden="true" /> : <PowerOff size={15} aria-hidden="true" />}{t(disabled ? "manage.enable" : "manage.disable")}</MenuItem>
                      <MenuItem danger disabled={Boolean(busyId)} onSelect={() => { close(); setEditing(null); setConfirmId(connection.id); }}><Trash2 size={15} aria-hidden="true" />{t("manage.delete")}</MenuItem>
                    </>}
                  </RowMenu>
                </> : null}
                below={!connection.canManage ? <p className="m-0 text-xs text-(color:--ash-700)">{t("managedByOwner")}</p>
                  : confirming ? (
                    <div role="group" aria-label={t("manage.deleteTitle", { name: connection.name })} className="grid gap-2.5 rounded-lg border border-(color:--line) bg-(--ash-50) p-3">
                      <p className="m-0 text-sm text-(color:--ink)">{t("manage.deleteBody", { name: connection.name })}</p>
                      <div className="flex flex-wrap gap-2">
                        <button ref={confirmRef} type="button" className={ROW_DANGER} disabled={Boolean(busyId)} onClick={() => void disconnect(connection.id, "manage.deleted")}>{working ? t("manage.deleting") : t("manage.deleteConfirm")}</button>
                        <button type="button" className={ROW_BUTTON} disabled={Boolean(busyId)} onClick={() => setConfirmId("")}>{t("cancel")}</button>
                      </div>
                    </div>
                  ) : editingHere === "rename" ? <RenameForm name={connection.name} busy={working} onSave={(value) => void rename(connection, value)} onCancel={() => setEditing(null)} />
                  : editingHere === "logo" ? <LogoForm name={connection.name} busy={working} onSave={(icon) => void setLogo(connection, icon)} onCancel={() => setEditing(null)} />
                  : null}
              />
            );
          })}
        </ConnectorList>
      )}

      <AddConnectorDialog m={m} titleId={titleId} />
    </section>
  );
}
