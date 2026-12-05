"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, FastForward, ShieldAlert, ShieldCheck } from "lucide-react";
import { Popover } from "@/app/ui/popover";
import { cardRunsAutomatically } from "@/lib/leadtita-trust";
import "@/app/auth-steps.css";
import "@/app/modal-dialog.css";

export type LeadtitaPermission = "ask" | "skip" | "danger";

const KEY = "leadta:leadtita-permission";
const DANGER_ACK_KEY = "leadta:leadtita-danger-ack";
// Default when the user has no saved choice; a saved "ask" or "skip" always wins.
export const DEFAULT_PERMISSION: LeadtitaPermission = "skip";
const OPTIONS: LeadtitaPermission[] = ["skip", "ask", "danger"];
const ICONS = { ask: ShieldCheck, skip: FastForward, danger: ShieldAlert } as const;

// "Peligro" lives only in memory: a reload falls back to the last saved safe choice.
let memory: LeadtitaPermission | null = null;
const listeners = new Set<() => void>();
function read(): LeadtitaPermission {
  if (memory) return memory;
  try { return localStorage.getItem(KEY) === "ask" ? "ask" : DEFAULT_PERMISSION; } catch { return DEFAULT_PERMISSION; }
}
function write(value: LeadtitaPermission) {
  memory = value;
  if (value !== "danger") try { localStorage.setItem(KEY, value); } catch { /* storage blocked: memory keeps it for this tab */ }
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function dangerAcknowledged() {
  try { return localStorage.getItem(DANGER_ACK_KEY) === "1"; } catch { return false; }
}

export const useLeadtitaPermission = () => useSyncExternalStore(subscribe, read, () => DEFAULT_PERMISSION);

/**
 * Whether a proposed card runs without the Yes/No step. Rules live in lib/leadtita-trust (shared with the server, which re-checks
 * them on confirm). Pass `change.autoAllowed` (false = the turn consumed untrusted content, always a card) and, for "Omitir",
 * `change.extra.credits` + `balance` to also apply the 30% / absolute credit caps client-side.
 */
export function runsWithoutAsking(permission: LeadtitaPermission, kind: string, change?: { autoAllowed?: boolean; extra?: { credits?: unknown }; balance?: number }) {
  return cardRunsAutomatically(permission, kind, { autoAllowed: change?.autoAllowed, credits: Number(change?.extra?.credits ?? 0), balance: change?.balance });
}

export function PermissionControl({ onResumeTyping }: { onResumeTyping: () => void }) {
  const t = useTranslations("leadSuiteChat.permissions");
  const permission = useLeadtitaPermission();
  const [open, setOpen] = useState(false);
  const [warning, setWarning] = useState(false);
  const [dontShow, setDontShow] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const Icon = ICONS[permission];

  useEffect(() => {
    if (warning && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }, [warning]);

  const choose = (value: LeadtitaPermission) => {
    setOpen(false);
    if (value === "danger" && permission !== "danger" && !dangerAcknowledged()) {
      setDontShow(false);
      setWarning(true);
      return;
    }
    write(value);
    window.setTimeout(onResumeTyping, 0);
  };

  const activateDanger = () => {
    if (dontShow) try { localStorage.setItem(DANGER_ACK_KEY, "1"); } catch { /* shows again next time */ }
    write("danger");
    dialogRef.current?.close();
  };

  return (
    <div className="ls-chat__control-wrap">
      <button ref={anchor} type="button" className={`ls-chat__control ls-chat__control--permission is-${permission}${open ? " is-open" : ""}`} onClick={() => setOpen((value) => !value)} aria-haspopup="menu" aria-expanded={open}>
        <Icon className="ls-chat__control-icon" size={15} aria-hidden="true" /><span>{t("label")}</span><span className="ls-chat__control-current">{t(`options.${permission}`)}</span><ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && (
        <Popover open onClose={() => setOpen(false)} anchorRef={anchor} role="menu" placement="top-start" offset={8} className="ls-chat__mode-menu" aria-label={t("label")}>
          <div className="ls-chat__mode-head"><strong>{t("title")}</strong><span>{t("help")}</span></div>
          <div className="ls-chat__mode-options" role="group" aria-label={t("label")}>
            {OPTIONS.map((value) => {
              const OptionIcon = ICONS[value];
              return (
                <button key={value} type="button" role="menuitem" aria-current={permission === value ? "true" : undefined} className={`ls-chat__mode-option is-${value}`} onClick={() => choose(value)}>
                  <span className="ls-chat__mode-option-icon"><OptionIcon size={16} aria-hidden="true" /></span>
                  <span className="ls-chat__mode-option-copy"><strong>{t(`options.${value}`)}</strong><small>{t(`hints.${value}`)}</small></span>
                  {permission === value ? <Check className="ls-chat__mode-check" size={16} aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        </Popover>
      )}
      {warning && (
        <dialog ref={dialogRef} className="modal-dialog" aria-labelledby="ls-danger-title" aria-describedby="ls-danger-text" onClose={() => { setWarning(false); onResumeTyping(); }} onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}>
          <div className="modal-body">
            <header className="modal-head">
              <span className="modal-icon ls-danger__icon" aria-hidden="true"><ShieldAlert size={20} /></span>
              <h2 id="ls-danger-title">{t("danger.title")}</h2>
            </header>
            <p id="ls-danger-text" className="modal-intro">{t("danger.intro")}</p>
            <ul className="ls-danger__risks">
              <li>{t("danger.risk1")}</li>
              <li>{t("danger.risk2")}</li>
              <li>{t("danger.risk3")}</li>
            </ul>
            <label className="ls-danger__check"><input type="checkbox" checked={dontShow} onChange={(event) => setDontShow(event.target.checked)} /><span>{t("danger.dontShow")}</span></label>
            <div className="ls-danger__actions">
              <button type="button" className="auth-secondary-button" onClick={() => dialogRef.current?.close()}>{t("danger.cancel")}</button>
              <button type="button" className="primary-button ls-danger__confirm" onClick={activateDanger}><ShieldAlert size={16} aria-hidden="true" /><span>{t("danger.confirm")}</span></button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
