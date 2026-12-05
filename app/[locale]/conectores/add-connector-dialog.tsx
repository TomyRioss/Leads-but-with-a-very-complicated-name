"use client";

import { useEffect, useRef, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, LoaderCircle, Plug, X } from "lucide-react";
import { FOCUS, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import type { useCustomMcp } from "./use-custom-mcp";
import { FIELD_LABEL, INPUT } from "./connector-ui";
import "@/app/modal-dialog.css";

/** Diálogo "Agregar servidor": nombre y URL del servidor MCP remoto; autenticación y datos OAuth quedan en opciones avanzadas. */
export function AddConnectorDialog({ m, titleId }: { m: ReturnType<typeof useCustomMcp>; titleId: string }) {
  const tc = useTranslations("Connectors");
  const { t, formOpen, setFormOpen, name, setName, url, setUrl, authMode, setAuthMode, token, setToken, clientId, setClientId, clientSecret, setClientSecret, busy, shownError, addConnection } = m;
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (formOpen && !dialog.open) dialog.showModal();
    if (!formOpen && dialog.open) dialog.close();
  }, [formOpen]);

  return (
    <dialog ref={dialogRef} className="modal-dialog" aria-labelledby={`${titleId}-dialog`} data-testid="add-connector-dialog" style={{ width: "min(480px, calc(100vw - 32px))" }}
      onClose={() => setFormOpen(false)} onClick={(event) => { if (event.target === event.currentTarget) setFormOpen(false); }}>
      {formOpen ? (
        <form className="modal-body" onSubmit={(event: FormEvent<HTMLFormElement>) => void addConnection(event)}>
          <header className="modal-head">
            <span className="modal-icon" aria-hidden="true"><Plug size={20} /></span>
            <h2 id={`${titleId}-dialog`}>{t("addTitle")}</h2>
            <button type="button" className="modal-close" onClick={() => setFormOpen(false)} aria-label={tc("close")}><X size={18} aria-hidden="true" /></button>
          </header>
          <p className="modal-intro">{tc("addLead")}</p>
          <label className={FIELD_LABEL}>{t("nameLabel")}<input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" className={INPUT} /></label>
          <label className={FIELD_LABEL}>{t("urlLabel")}<input required type="url" inputMode="url" placeholder="https://mcp.example.com/mcp" value={url} onChange={(event) => setUrl(event.target.value)} autoComplete="url" className={INPUT} /></label>
          <p className="m-0 -mt-1.5 text-xs text-(color:--muted)">{t("httpsHint")}</p>
          <details className="group rounded-xl border border-(color:--line) p-3" data-testid="advanced-details" open={authMode !== "none"}>
            <summary className={`flex cursor-pointer list-none items-center justify-between gap-2 rounded-md text-[13px] font-semibold text-(color:--ash-800) [&::-webkit-details-marker]:hidden ${FOCUS}`}>
              {tc("advanced")}<ChevronDown size={16} aria-hidden="true" className="transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-3 grid gap-3">
              <label className={FIELD_LABEL}>{t("authLabel")}
                <select value={authMode} onChange={(event) => setAuthMode(event.target.value as "none" | "token" | "oauth")} className={INPUT}>
                  <option value="none">{t("modes.none")}</option><option value="token">{t("modes.token")}</option><option value="oauth">{t("modes.oauth")}</option>
                </select>
              </label>
              {authMode === "token" && <label className={FIELD_LABEL}>{t("tokenLabel")}<input required type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="new-password" className={INPUT} /></label>}
              {authMode === "oauth" && <div className="grid gap-3" data-testid="oauth-details">
                <p className="m-0 text-xs text-(color:--muted)">{t("oauthAuto")}</p>
                <label className={FIELD_LABEL}>{t("clientIdLabel")}<input value={clientId} onChange={(event) => setClientId(event.target.value)} autoComplete="off" className={INPUT} /></label>
                <label className={FIELD_LABEL}>{t("clientSecretLabel")}<input type="password" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} autoComplete="new-password" className={INPUT} /></label>
              </div>}
            </div>
          </details>
          {shownError && <p role="alert" className="m-0 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">{shownError}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setFormOpen(false)}>{t("cancel")}</button>
            <button type="submit" className={PRIMARY_BUTTON} disabled={busy}>{busy ? <LoaderCircle size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}{busy ? t("saving") : t("add")}</button>
          </div>
        </form>
      ) : null}
    </dialog>
  );
}
