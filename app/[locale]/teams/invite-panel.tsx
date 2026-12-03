"use client";

import { useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, Link2, LoaderCircle, Mail, Send, Ticket, X } from "lucide-react";
import { CARD, FOCUS, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { FIELD, FIELD_LABEL, RoleChip, useFormatters, useTeamError } from "./team-ui";
import type { InviteRole, TeamInvite, TeamRole } from "./teams-types";

type Props = { invites: TeamInvite[]; onCreated: (invite: TeamInvite) => void; onRevoked: (id: string) => void; onError: (message: string) => void };

/** Copia al portapapeles; sin permiso del navegador cae a seleccionar el texto. */
async function copyText(text: string, input: HTMLInputElement | null) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (!input) return false;
    input.select();
    try { return document.execCommand("copy"); } catch { return false; }
  }
}

export function InviteForm({ viewerRole, onCreated, onError }: Pick<Props, "onCreated" | "onError"> & { viewerRole: TeamRole }) {
  const t = useTranslations("Teams.invite");
  const roles = useTranslations("Teams.roles");
  const help = useTranslations("Teams.roleHelp");
  const errorMessage = useTeamError();
  const uid = useId();
  const [role, setRole] = useState<InviteRole>("seller");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<"" | "link" | "email">("");
  const [notice, setNotice] = useState("");
  const [linkNotice, setLinkNotice] = useState("");

  async function create(kind: "link" | "email") {
    setBusy(kind);
    setNotice("");
    setLinkNotice("");
    const result = await requestJson<{ invite: TeamInvite }>("/api/teams/invites", { method: "POST", body: JSON.stringify(kind === "email" ? { kind, role, email: email.trim() } : { kind, role }) });
    setBusy("");
    if (!result.ok) { onError(errorMessage(result.error, result.status)); return; }
    // El 201 no trae `uses`; la url viaja solo acá (el listado no la devuelve).
    onCreated({ ...result.data.invite, uses: 0 });
    if (kind === "email") { setNotice(t("emailCreated", { email: email.trim() })); setEmail(""); } else setLinkNotice(t("linkCreated"));
  }

  return (
    <section aria-labelledby="team-invite-title" className={CARD}>
      <h2 id="team-invite-title" className="text-lg font-bold tracking-tight">{t("title")}</h2>
      <p className="mt-1 max-w-2xl text-sm text-(color:--muted)">{t("intro")}</p>

      <div className="mt-5 max-w-sm">
        <label htmlFor={`${uid}-role`} className={FIELD_LABEL}>{t("roleLabel")}</label>
        <select id={`${uid}-role`} className={`${FIELD} mt-1.5`} value={role} aria-describedby={`${uid}-role-help`} onChange={(event) => setRole(event.target.value as InviteRole)}>
          <option value="seller">{roles("seller")}</option>
          {viewerRole === "owner" ? <option value="admin">{roles("admin")}</option> : null}
        </select>
        <p id={`${uid}-role-help`} className="mt-1.5 text-xs text-(color:--muted)">{help(role)}</p>
      </div>

      <div className="mt-6 grid gap-5 border-t border-(color:--line) pt-5 md:grid-cols-2">
        <div className="flex flex-col items-start gap-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><Link2 size={16} aria-hidden="true" />{t("byLink")}</h3>
          <p className="text-sm text-(color:--muted)">{t("byLinkText")}</p>
          <button type="button" className={`${PRIMARY_BUTTON} mt-auto`} disabled={busy !== ""} onClick={() => void create("link")}>
            {busy === "link" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
            {busy === "link" ? t("creating") : t("createLink")}
          </button>
          <p role="status" className="min-h-5 text-sm font-medium text-(color:--ash-800)">{linkNotice}</p>
        </div>
        <form className="flex flex-col items-start gap-3 md:border-l md:border-(color:--line) md:pl-5" onSubmit={(event) => { event.preventDefault(); void create("email"); }}>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><Mail size={16} aria-hidden="true" />{t("byEmail")}</h3>
          <p className="text-sm text-(color:--muted)">{t("byEmailText")}</p>
          <div className="w-full">
            <label htmlFor={`${uid}-email`} className={FIELD_LABEL}>{t("emailLabel")}</label>
            <input id={`${uid}-email`} type="email" required autoComplete="off" maxLength={254} className={`${FIELD} mt-1.5`} placeholder={t("emailPlaceholder")} value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <button type="submit" className={SECONDARY_BUTTON} disabled={busy !== "" || !email.trim()}>
            {busy === "email" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
            {busy === "email" ? t("creating") : t("sendEmail")}
          </button>
          <p role="status" className="min-h-5 text-sm font-medium text-(color:--ash-800)">{notice}</p>
        </form>
      </div>
    </section>
  );
}

function InviteRow({ invite, onRevoked, onError }: { invite: TeamInvite } & Pick<Props, "onRevoked" | "onError">) {
  const t = useTranslations("Teams.invites");
  const errorMessage = useTeamError();
  const format = useFormatters();
  const inputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const [revoking, setRevoking] = useState(false);
  const label = invite.kind === "email" ? invite.email : t("kindLink");

  async function copy() {
    const ok = await copyText(invite.url ?? "", inputRef.current);
    setCopied(ok ? "yes" : "no");
    window.setTimeout(() => setCopied(""), 2500);
  }

  async function revoke() {
    setRevoking(true);
    const result = await requestJson<unknown>(`/api/teams/invites/${encodeURIComponent(invite.id)}`, { method: "DELETE" });
    setRevoking(false);
    if (!result.ok) { onError(errorMessage(result.error, result.status)); return; }
    onRevoked(invite.id);
  }

  return (
    <li className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
            {invite.kind === "email" ? <Mail size={15} aria-hidden="true" /> : <Link2 size={15} aria-hidden="true" />}
            {invite.kind === "email" ? <span className="truncate wrap-anywhere">{invite.email}</span> : t("kindLink")}
          </span>
          <RoleChip role={invite.role} />
          <span className="text-xs text-(color:--muted)">{t("expires", { date: format.date(invite.expiresAt) })}</span>
          <span className="inline-flex items-center gap-1 text-xs text-(color:--muted)"><Ticket size={13} aria-hidden="true" />{t("uses", { count: invite.uses })}</span>
        </div>
        {invite.kind === "link" && invite.url ? (
          <div className="mt-3 flex max-w-2xl gap-2">
            <input ref={inputRef} readOnly value={invite.url} aria-label={t("urlLabel")} onFocus={(event) => event.currentTarget.select()} className={`${FIELD} min-w-0 font-mono text-xs`} />
            <button type="button" aria-label={t("copyAria")} onClick={() => void copy()} className={`${SECONDARY_BUTTON} shrink-0 ${copied === "yes" ? "border-(color:--lime-dark)! bg-(--lime)!" : ""}`}>
              {copied === "yes" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copied === "yes" ? t("copied") : t("copy")}
            </button>
          </div>
        ) : null}
        {invite.kind === "link" && !invite.url ? (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-(color:--muted)"><Link2 size={13} className="mt-0.5 shrink-0" aria-hidden="true" /><span><span className="font-semibold text-(color:--ink)">{t("activeNoUrl")}.</span> {t("activeNoUrlHint")}</span></p>
        ) : null}
        <p role="status" className="text-xs font-medium text-(color:--ash-800)">{copied === "yes" ? t("copiedStatus") : copied === "no" ? t("copyFailed") : ""}</p>
      </div>
      <button type="button" aria-label={t("revokeAria", { label })} disabled={revoking} onClick={() => void revoke()} className={`${SECONDARY_BUTTON} justify-self-start text-[#8a1c12] hover:bg-[#fff6f5] md:justify-self-end ${FOCUS}`}>
        {revoking ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
        {revoking ? t("revoking") : t("revoke")}
      </button>
    </li>
  );
}

export function InvitesList({ invites, onRevoked, onError }: Pick<Props, "invites" | "onRevoked" | "onError">) {
  const t = useTranslations("Teams.invites");
  return (
    <section aria-labelledby="team-invites-title" className={CARD}>
      <h2 id="team-invites-title" className="mb-5 text-lg font-bold tracking-tight">{t("title")}</h2>
      {invites.length === 0 ? (
        <div className="flex items-start gap-3 rounded-xl border border-dashed border-(color:--ash-300) bg-(--ash-50) p-4">
          <Ticket size={18} className="mt-0.5 shrink-0 text-(color:--ash-700)" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold">{t("emptyTitle")}</p>
            <p className="text-sm text-(color:--muted)">{t("emptyText")}</p>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-(color:--line)">
          {invites.map((invite) => <InviteRow key={invite.id} invite={invite} onRevoked={onRevoked} onError={onError} />)}
        </ul>
      )}
    </section>
  );
}
