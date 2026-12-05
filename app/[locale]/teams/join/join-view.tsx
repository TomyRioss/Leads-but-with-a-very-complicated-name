"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { CircleAlert, LoaderCircle, LogOut, User, UserPlus } from "lucide-react";
import { getPathname, Link } from "@/i18n/navigation";
import { requestJson } from "@/app/workspace/workspace-ui";
import { writeBusinessCache } from "@/app/active-business";
import { getSession, invalidateSession } from "@/lib/client/session";
import { useTeamError } from "../team-ui";
import type { InviteRole } from "../teams-types";

type Invite = { business: { name: string }; role: InviteRole; email?: string; valid: boolean; hasSession: boolean };
type View =
  | { kind: "loading" }
  | { kind: "ready"; invite: Invite }
  | { kind: "invalid" }
  | { kind: "expired" }
  | { kind: "error" };

/** Pantalla de una invitación (?token=): con sesión acepta; sin sesión manda a crear cuenta o iniciar sesión con la invitación. */
export function JoinView() {
  const t = useTranslations("Teams.join");
  const roles = useTranslations("Teams.roles");
  const errorMessage = useTeamError();
  const locale = useLocale();
  const token = useSearchParams().get("token") ?? "";
  const [view, setView] = useState<View>({ kind: "loading" });
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState("");
  const [sessionEmail, setSessionEmail] = useState("");
  const [switching, setSwitching] = useState(false);
  const [serverMismatch, setServerMismatch] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    if (!token) { setView({ kind: "invalid" }); return; }
    const result = await requestJson<Invite>(`/api/teams/join?token=${encodeURIComponent(token)}`);
    if (result.ok) setView(result.data.valid ? { kind: "ready", invite: result.data } : { kind: "invalid" });
    else if (result.error === "expired") setView({ kind: "expired" });
    else if (result.error === "invalid_token" || result.error === "not_found" || result.status === 404) setView({ kind: "invalid" });
    else setView({ kind: "error" });
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // Cuenta con sesión abierta: se muestra en la tarjeta y se compara con el email invitado.
  const hasSession = view.kind === "ready" && view.invite.hasSession;
  useEffect(() => {
    if (!hasSession) return;
    let current = true;
    getSession().then((result) => { if (current && result.user?.email) setSessionEmail(String(result.user.email)); }).catch(() => undefined);
    return () => { current = false; };
  }, [hasSession]);

  // El foco pasa al título al cambiar de estado (lectores de pantalla anuncian el resultado).
  useEffect(() => { if (view.kind !== "loading") headingRef.current?.focus(); }, [view.kind]);

  async function accept() {
    setAccepting(true);
    setAcceptError("");
    const result = await requestJson<{ businessId: string }>("/api/teams/join", { method: "POST", body: JSON.stringify({ token }) });
    if (!result.ok) {
      setAccepting(false);
      if (result.error === "expired") { setView({ kind: "expired" }); return; }
      if (result.error === "invalid_token") { setView({ kind: "invalid" }); return; }
      if (result.error === "email_mismatch") { setServerMismatch(true); return; }
      setAcceptError(errorMessage(result.error, result.status));
      return;
    }
    // Negocio activo = el del equipo. Si ya quedó activo por el join, este pedido es inocuo.
    await requestJson<unknown>("/api/businesses/active", { method: "PATCH", body: JSON.stringify({ businessId: result.data.businessId }) });
    invalidateSession();
    writeBusinessCache(null);
    // Navegación completa: la sesión (membresías) y el negocio activo arrancan de cero.
    window.location.assign(getPathname({ href: "/lead-suite", locale }));
  }

  // Cierra la sesión actual y vuelve a esta invitación en /login para entrar con la cuenta invitada.
  async function switchAccount() {
    setSwitching(true);
    setAcceptError("");
    const response = await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    if (!response?.ok) { setSwitching(false); setAcceptError(errorMessage("network", 0)); return; }
    invalidateSession();
    writeBusinessCache(null);
    window.location.assign(`${getPathname({ href: "/login", locale })}?invite=${encodeURIComponent(token)}`);
  }

  if (view.kind === "loading") {
    return (
      <div className="flex items-center gap-2.5 text-(color:--muted)" role="status" aria-live="polite">
        <LoaderCircle className="auth-spin" size={20} aria-hidden="true" />
        <h1 id="join-title" className="text-[15px]! font-[550]! tracking-normal! text-(color:--muted)!">{t("loading")}</h1>
      </div>
    );
  }

  if (view.kind !== "ready") {
    const failed = view.kind === "error";
    return (
      <>
        <div className="auth-verify-icon" data-tone="error" aria-hidden="true"><CircleAlert size={22} /></div>
        <h1 id="join-title" ref={headingRef} tabIndex={-1}>{t(view.kind === "expired" ? "expiredTitle" : "invalidTitle")}</h1>
        <p className="auth-intro" role="alert">{failed ? t("loadError") : t(view.kind === "expired" ? "expiredText" : "invalidText")}</p>
        <div className="auth-verify-actions">
          {failed
            ? <button type="button" className="primary-button auth-submit" onClick={() => { setView({ kind: "loading" }); void load(); }}>{t("retry")}</button>
            : <Link className="auth-secondary-button" href="/">{t("goHome")}</Link>}
        </div>
      </>
    );
  }

  const { invite } = view;
  const query = `?invite=${encodeURIComponent(token)}`;
  const mismatch = serverMismatch || Boolean(invite.email && sessionEmail && invite.email.trim().toLowerCase() !== sessionEmail.trim().toLowerCase());
  return (
    <>
      <div className="auth-verify-icon" aria-hidden="true"><UserPlus size={22} /></div>
      <h1 id="join-title" ref={headingRef} tabIndex={-1}>{t("title", { business: invite.business.name })}<span className="brand-dot" aria-hidden="true">.</span></h1>
      <p className="auth-intro">{t("asRole", { role: roles(invite.role) })} {t("shared")}</p>
      {invite.email ? <p className="auth-intro">{t("forEmail", { email: invite.email })}</p> : null}
      {invite.hasSession && sessionEmail ? (
        <p className="flex items-center gap-2 rounded-[7px] border border-(color:--line) bg-(--ash-50) px-3 py-2 text-[13px] text-(color:--ink)" data-testid="join-session">
          <User size={16} className="shrink-0 text-(color:--muted)" aria-hidden="true" />
          <span>{t("signedInAs", { email: sessionEmail })}</span>
        </p>
      ) : null}
      {mismatch ? <p className="auth-error" role="alert">{t("mismatch")}</p> : null}
      {acceptError ? <p className="auth-error" role="alert">{acceptError}</p> : null}
      {invite.hasSession ? (
        <div className="auth-verify-actions">
          {mismatch ? (
            <button type="button" className="primary-button auth-submit" disabled={switching} onClick={() => void switchAccount()}>
              <LogOut size={16} aria-hidden="true" />{switching ? t("switching") : t("switchAccount")}
            </button>
          ) : null}
          <button type="button" className={mismatch ? "auth-secondary-button disabled:cursor-not-allowed disabled:opacity-50" : "primary-button auth-submit"} disabled={accepting || mismatch} onClick={() => void accept()}>{accepting ? t("accepting") : t("accept")}</button>
        </div>
      ) : (
        <>
          <p className="auth-intro">{t("needAccount")}</p>
          <div className="auth-verify-actions">
            <Link className="primary-button auth-submit" href={`/register${query}`}>{t("createAccount")}</Link>
            <Link className="auth-secondary-button" href={`/login${query}`}>{t("haveAccount")}</Link>
          </div>
        </>
      )}
    </>
  );
}
