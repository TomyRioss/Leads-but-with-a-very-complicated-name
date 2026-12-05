"use client";

import { useId } from "react";
import { AlertTriangle, Blocks, Check, Copy, LoaderCircle, RefreshCw, Unplug } from "lucide-react";
import { SiClaude } from "react-icons/si";
import { FOCUS } from "@/app/workspace/workspace-ui";
import { useTeamAccess } from "@/app/team-access";
import { SCOPE_ORDER, useConnectedApps, useCopyConnectorUrl } from "./use-connected-apps";
import { ConnectorList, ConnectorRow, LogoBox, MenuItem, ROW_BUTTON, ROW_DANGER, RowMenu } from "./connector-ui";
import { useTranslations } from "next-intl";

/** Apps externas (claude.ai, ChatGPT…) autorizadas a usar Leadta por OAuth: filas con "…" > Desconectar. Solo con sesión. */
export function ConnectedAppsPanel() {
  const tc = useTranslations("Connectors");
  const { canManageBusiness } = useTeamAccess();
  const titleId = useId();
  const { t, status, grants, error, notice, confirmId, setConfirmId, busyId, headingRef, confirmRef, load, disconnect, formatDate } = useConnectedApps();
  if (status === "hidden") return null;

  return (
    <section aria-labelledby={titleId} aria-busy={status === "loading"} className="grid gap-3">
      <div className="min-w-0">
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className={`m-0 text-lg font-bold tracking-tight text-(color:--ink) outline-none`}>{t("title")}</h2>
        <p className="m-0 mt-0.5 text-[13px] text-(color:--muted)">{t("description")}</p>
      </div>
      {status === "loading" && <p role="status" className="m-0 flex items-center gap-2 text-sm text-(color:--muted)"><LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("loading")}</p>}
      {error && <p role="alert" className="m-0 flex flex-wrap items-center gap-3 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">
        <AlertTriangle size={16} aria-hidden="true" />{error}
        {status === "error" && <button type="button" onClick={() => void load()} className={`inline-flex items-center gap-1 rounded-md font-semibold underline underline-offset-2 ${FOCUS}`}><RefreshCw size={14} aria-hidden="true" />{t("retry")}</button>}
      </p>}
      {notice && <p role="status" className="m-0 rounded-lg border border-(color:--lime-dark) bg-(--ash-50) px-3 py-2 text-sm text-(color:--ink)">{notice}</p>}

      {status === "ready" && grants.length > 0 && (
        <ConnectorList>
          {grants.map((grant) => {
            const scopes = SCOPE_ORDER.filter((scope) => grant.scopes?.includes(scope));
            const connected = formatDate(grant.createdAt);
            const lastUsed = formatDate(grant.lastUsedAt);
            const busy = busyId === grant.id;
            const confirming = confirmId === grant.id;
            const meta = [connected ? t("connectedAt", { date: connected }) : null, lastUsed ? t("lastUsed", { date: lastUsed }) : t("neverUsed")].filter(Boolean).join(" · ");
            return (
              <ConnectorRow key={grant.id} testId={`connected-app-${grant.id}`}
                logo={/claude/i.test(grant.clientName) ? <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-(color:--line) bg-(--paper)" aria-hidden="true"><SiClaude size={20} color="#D97757" /></span> : <LogoBox Icon={Blocks} />}
                name={grant.clientName} subtitle={meta}
                status={scopes.length > 0 ? <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={t("scopesLabel")}>{scopes.map((scope) => <li key={scope} className="rounded-full bg-(--ash-100) px-2 py-0.5 text-[11px] font-semibold text-(color:--ash-700)">{t(`scopes.${scope}`)}</li>)}</ul> : null}
                actions={canManageBusiness && !confirming ? (
                  <RowMenu label={tc("moreActions", { name: grant.clientName })}>
                    {(close) => <MenuItem label={t("disconnectTitle", { client: grant.clientName })} disabled={Boolean(busyId)} onSelect={() => { close(); setConfirmId(grant.id); }}><Unplug size={15} aria-hidden="true" />{t("disconnect")}</MenuItem>}
                  </RowMenu>
                ) : null}
                below={confirming ? (
                  <div role="group" aria-label={t("disconnectTitle", { client: grant.clientName })} className="grid gap-2.5 rounded-lg border border-(color:--line) bg-(--ash-50) p-3">
                    <p className="m-0 text-sm text-(color:--ink)">{t("disconnectBody", { client: grant.clientName })}</p>
                    <div className="flex flex-wrap gap-2">
                      <button ref={confirmRef} type="button" className={ROW_DANGER} disabled={busy} onClick={() => void disconnect(grant)}>{busy ? t("disconnecting") : t("disconnectConfirm")}</button>
                      <button type="button" className={ROW_BUTTON} disabled={busy} onClick={() => setConfirmId("")}>{t("cancel")}</button>
                    </div>
                  </div>
                ) : null}
              />
            );
          })}
        </ConnectorList>
      )}

      {status === "ready" && (grants.length === 0 ? (
        <div className="grid gap-3 rounded-xl border border-dashed border-(color:--line) px-5 py-5">
          <p className="m-0 text-sm text-(color:--ash-700)">{t("empty")}</p>
          <ConnectUrlBox />
        </div>
      ) : (
        <details className="group rounded-xl border border-(color:--line) px-4 py-3">
          <summary className={`cursor-pointer list-none rounded-md text-[13px] font-semibold text-(color:--ash-800) [&::-webkit-details-marker]:hidden ${FOCUS}`}>{t("howTo")}</summary>
          <div className="mt-3"><ConnectUrlBox /></div>
        </details>
      ))}
    </section>
  );
}

/** URL del conector MCP de Leadta con botón de copiar y pasos para claude.ai y ChatGPT. */
function ConnectUrlBox() {
  const t = useTranslations("integrations.apps");
  const { url, copy, copyUrl } = useCopyConnectorUrl();
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <span className="text-xs font-semibold text-(color:--ash-800)">{t("urlLabel")}</span>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 basis-56 truncate rounded-lg border border-(color:--line) bg-(--ash-50) px-3 py-2 text-[13px] text-(color:--ink)">{url}</code>
          <button type="button" className={ROW_BUTTON} onClick={() => void copyUrl()}>{copy === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copy === "copied" ? t("copied") : t("copy")}</button>
        </div>
        <p role="status" className="m-0 min-h-4 text-xs text-(color:--muted)">{copy === "error" ? t("copyError") : ""}</p>
      </div>
      <ol className="m-0 grid list-decimal gap-1 pl-5 text-[13px] text-(color:--ash-700)">
        <li>{t("claude")}</li>
        <li>{t("chatgpt")}</li>
      </ol>
    </div>
  );
}
