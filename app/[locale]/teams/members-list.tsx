"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { LoaderCircle, Trash2, UserPlus } from "lucide-react";
import { CARD, FOCUS, SECONDARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { Avatar, FIELD, FIELD_LABEL, RoleChip, useFormatters, useTeamError } from "./team-ui";
import type { InviteRole, TeamMember, TeamRole } from "./teams-types";

type Props = {
  members: TeamMember[];
  viewerRole: TeamRole;
  actorId: string;
  onChanged: (member: TeamMember) => void;
  onRemoved: (id: string) => void;
  onError: (message: string) => void;
};

/** Barra de créditos gastados contra el tope; sin tope solo muestra el gasto. */
function SpendBar({ member }: { member: TeamMember }) {
  const t = useTranslations("Teams.members");
  const format = useFormatters();
  const capped = member.monthlyCap > 0;
  const percent = capped ? Math.min(100, Math.round((member.spentThisMonth / member.monthlyCap) * 100)) : 0;
  const reached = capped && member.spentThisMonth >= member.monthlyCap;
  return (
    <div className="min-w-0">
      <p className="text-sm text-(color:--ink)">
        {capped ? t("spentOf", { spent: format.number(member.spentThisMonth), cap: format.number(member.monthlyCap) }) : t("spentOnly", { spent: format.number(member.spentThisMonth) })}
        {reached ? <span className="ml-2 text-xs font-semibold text-[#8a1c12]">{t("capReached")}</span> : null}
      </p>
      {capped ? (
        <div role="progressbar" aria-label={t("progressLabel", { name: member.name })} aria-valuemin={0} aria-valuemax={member.monthlyCap} aria-valuenow={Math.min(member.spentThisMonth, member.monthlyCap)}
          className="mt-2 h-2 overflow-hidden rounded-full bg-(--ash-150)">
          <div className={`h-full rounded-full ${reached ? "bg-[#c0392b]" : percent >= 80 ? "bg-(--ash-700)" : "bg-(--lime-dark)"}`} style={{ width: `${percent}%` }} />
        </div>
      ) : <p className="mt-1 text-xs text-(color:--muted)">{t("noCap")}</p>}
    </div>
  );
}

function MemberRow({ member, viewerRole, actorId, onChanged, onRemoved, onError }: { member: TeamMember } & Omit<Props, "members">) {
  const t = useTranslations("Teams.members");
  const roles = useTranslations("Teams.roles");
  const errorMessage = useTeamError();
  const format = useFormatters();
  const uid = useId();
  const isOwner = member.role === "owner";
  // El dueño gestiona a todos menos a sí mismo; un admin solo a los vendedores y puede darse de baja (no cambia su rol ni su tope).
  const manageable = !isOwner && (viewerRole === "owner" || member.role === "seller");
  const canChangeRole = manageable && viewerRole === "owner";
  const canLeave = !isOwner && member.userId === actorId;
  const [cap, setCap] = useState(String(member.monthlyCap));
  const [busy, setBusy] = useState<"" | "role" | "cap" | "remove" | "reactivate">("");
  const [confirming, setConfirming] = useState(false);
  // El tope guardado cambia desde afuera (recarga): el borrador lo sigue mientras no haya edición propia.
  const [seenCap, setSeenCap] = useState(member.monthlyCap);
  if (seenCap !== member.monthlyCap) { setSeenCap(member.monthlyCap); setCap(String(member.monthlyCap)); }
  const capNumber = Math.floor(Number(cap));
  const capValid = cap.trim() !== "" && Number.isFinite(capNumber) && capNumber >= 0 && capNumber <= 1_000_000;
  const dirty = capValid && capNumber !== member.monthlyCap;

  async function patch(body: { role?: InviteRole; monthlyCap?: number; active?: boolean }, kind: "role" | "cap" | "reactivate") {
    setBusy(kind);
    const result = await requestJson<unknown>(`/api/teams/members/${encodeURIComponent(member.id)}`, { method: "PATCH", body: JSON.stringify(body) });
    setBusy("");
    if (!result.ok) { onError(errorMessage(result.error, result.status)); if (kind === "cap") setCap(String(member.monthlyCap)); return; }
    onChanged({ ...member, ...body });
  }

  async function remove() {
    setBusy("remove");
    const result = await requestJson<unknown>(`/api/teams/members/${encodeURIComponent(member.id)}`, { method: "DELETE" });
    setBusy("");
    if (!result.ok) { onError(errorMessage(result.error, result.status)); setConfirming(false); return; }
    onRemoved(member.id);
  }

  return (
    <li className="py-5 first:pt-0 last:pb-0" aria-label={member.name || member.email}>
      <div className="grid gap-x-5 gap-y-4 lg:grid-cols-[minmax(0,1.2fr)_11rem_minmax(0,13rem)_minmax(0,1fr)_auto] lg:items-start">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={member.name || member.email} />
          <div className="min-w-0">
            <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-(color:--ink)">
              <span className="truncate">{member.name || member.email}</span>
              {member.active ? null : <span className="shrink-0 rounded-full border border-(color:--line) px-2 py-0.5 text-[11px] font-semibold text-(color:--muted)">{t("inactive")}</span>}
            </p>
            <p className="truncate text-xs text-(color:--muted)">{member.email}</p>
            <p className="mt-0.5 text-xs text-(color:--muted)">{t("lastActive")}: {member.lastActiveAt ? format.dateTime(member.lastActiveAt) : t("neverActive")}</p>
          </div>
        </div>

        <div>
          <label htmlFor={`${uid}-role`} className={FIELD_LABEL}>{t("role")}</label>
          <div className="mt-1.5">
            {!canChangeRole ? <RoleChip role={member.role} /> : (
              <select id={`${uid}-role`} aria-label={t("roleAria", { name: member.name || member.email })} className={FIELD} value={member.role} disabled={busy !== ""}
                onChange={(event) => void patch({ role: event.target.value as InviteRole }, "role")}>
                <option value="admin">{roles("admin")}</option>
                <option value="seller">{roles("seller")}</option>
              </select>
            )}
          </div>
        </div>

        <div>
          <label htmlFor={`${uid}-cap`} className={FIELD_LABEL}>{t("cap")}</label>
          {isOwner ? <p className="mt-2 text-sm text-(color:--muted)">{t("ownerNoCap")}</p> : !manageable ? <p className="mt-2 text-sm text-(color:--muted)">{member.monthlyCap > 0 ? t("capFixed", { cap: format.number(member.monthlyCap) }) : t("noCap")}</p> : (
            <form className="mt-1.5 flex gap-2" onSubmit={(event) => { event.preventDefault(); if (dirty) void patch({ monthlyCap: capNumber }, "cap"); }}>
              <input id={`${uid}-cap`} type="number" inputMode="numeric" min={0} max={1000000} step={1} value={cap} aria-label={t("capAria", { name: member.name || member.email })}
                aria-describedby={`${uid}-cap-hint`} aria-invalid={!capValid} disabled={busy !== ""} className={`${FIELD} min-w-0`} onChange={(event) => setCap(event.target.value)} />
              {dirty ? (
                <button type="submit" disabled={busy !== ""} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-(--ash-950) px-3 text-sm font-semibold text-(color:--paper) hover:bg-(--ash-800) disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)">
                  {busy === "cap" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-label={t("saving")} /> : t("save")}
                </button>
              ) : null}
            </form>
          )}
          {!manageable ? null : <p id={`${uid}-cap-hint`} className="mt-1 text-xs text-(color:--muted)">{t("capHint")}</p>}
        </div>

        <div>
          <p className={FIELD_LABEL}>{t("spent")}</p>
          <div className="mt-2"><SpendBar member={member} /></div>
        </div>

        <div className="lg:pt-6">
          {isOwner || !(manageable || (canLeave && member.active)) ? null : !member.active ? (
            <button type="button" disabled={busy !== ""} onClick={() => void patch({ active: true }, "reactivate")} className={SECONDARY_BUTTON}>
              {busy === "reactivate" ? t("reactivating") : t("reactivate")}
            </button>
          ) : confirming ? (
            <div role="group" aria-label={t("removeAria", { name: member.name || member.email })} className="grid gap-2">
              <p className="max-w-56 text-xs text-(color:--ash-800)">{t("removeConfirm", { name: member.name || member.email })}</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy !== ""} autoFocus onClick={() => void remove()} className={`inline-flex min-h-11 items-center justify-center rounded-lg bg-[#8a1c12] px-3 text-sm font-semibold text-white hover:bg-[#6f160e] disabled:opacity-60 ${FOCUS}`}>
                  {busy === "remove" ? t("removing") : t("removeYes")}
                </button>
                <button type="button" disabled={busy !== ""} onClick={() => setConfirming(false)} className={`${SECONDARY_BUTTON} px-3`}>{t("cancel")}</button>
              </div>
            </div>
          ) : (
            <button type="button" aria-label={t("removeAria", { name: member.name || member.email })} onClick={() => setConfirming(true)} className={`${SECONDARY_BUTTON} text-[#8a1c12] hover:bg-[#fff6f5]`}>
              <Trash2 size={16} aria-hidden="true" />{t("remove")}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

export function MembersList({ members, viewerRole, actorId, onChanged, onRemoved, onError }: Props) {
  const t = useTranslations("Teams.members");
  const others = members.filter((member) => member.role !== "owner");
  return (
    <section aria-labelledby="team-members-title" className={CARD}>
      <h2 id="team-members-title" className="mb-5 text-lg font-bold tracking-tight">{t("title")}</h2>
      <ul className="divide-y divide-(color:--line)">
        {members.map((member) => <MemberRow key={member.id} member={member} viewerRole={viewerRole} actorId={actorId} onChanged={onChanged} onRemoved={onRemoved} onError={onError} />)}
      </ul>
      {others.length === 0 ? (
        <div className="mt-5 flex items-start gap-3 rounded-xl border border-dashed border-(color:--ash-300) bg-(--ash-50) p-4">
          <UserPlus size={18} className="mt-0.5 shrink-0 text-(color:--ash-700)" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold">{t("emptyTitle")}</p>
            <p className="text-sm text-(color:--muted)">{t("emptyText")}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
