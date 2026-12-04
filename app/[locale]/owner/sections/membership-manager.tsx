"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { LIMIT_KEYS, LIMIT_MAX, resolveEntitlements, type BillingMode, type Currency, type CustomLimits, type PlanSpec } from "@/lib/membership";
import { subscriptionPlans } from "@/lib/plans";
import type { MembershipView, TemplateView } from "@/lib/server/membership";
import { controlClass, dangerButton, errorBox, ghostButton, hintText, isUnauthorized, mutedText, okBox, ownerFetch, type OwnerResult, primaryButton, smallButton, useOwnerFormat } from "../ui";

// "Membresía" tools of the user drawer: assign a standard or custom plan (manual or Mercado Pago link), edit limits, manage templates.

type LimitKey = (typeof LIMIT_KEYS)[number];
type Draft = { name: string; credits: string; price: string; currency: Currency; limits: Record<LimitKey, string> };
type Load = { membership: MembershipView | null; templates: TemplateView[] };

const growth = subscriptionPlans.find((plan) => plan.id === "growth");
const blankDraft = (): Draft => ({
  name: "", credits: String(growth?.credits ?? 0), price: "", currency: "ARS",
  limits: { whatsappMonthly: String(growth?.limits.whatsappMonthly ?? ""), emailMonthly: String(growth?.limits.emailMonthly ?? ""), scheduledMonthly: String(growth?.limits.scheduledMonthly ?? ""), maxBusinesses: "5", maxTeamMembers: "" },
});
const fromLimits = (limits: CustomLimits) => Object.fromEntries(LIMIT_KEYS.map((key) => [key, limits[key] === undefined ? "" : String(limits[key])])) as Record<LimitKey, string>;
const draftOf = (value: { name: string; credits: number; price: number; currency: Currency; limits: CustomLimits }): Draft => ({ name: value.name, credits: String(value.credits), price: String(value.price), currency: value.currency, limits: fromLimits(value.limits) });

/** Draft -> API payload; null when a field is not a valid number. Empty limit = plan default. */
function limitsOf(texts: Record<LimitKey, string>): CustomLimits | null {
  const limits: CustomLimits = {};
  for (const key of LIMIT_KEYS) {
    const text = texts[key].trim();
    if (text === "") continue;
    const value = Number(text);
    if (!Number.isInteger(value) || value < 0 || value > LIMIT_MAX) return null;
    limits[key] = value;
  }
  return limits;
}
function specOf(draft: Draft): PlanSpec | null {
  const limits = limitsOf(draft.limits);
  const credits = Number(draft.credits);
  const price = Number(draft.price === "" ? 0 : draft.price);
  if (!limits || !draft.name.trim() || !Number.isInteger(credits) || credits < 0 || credits > LIMIT_MAX || !Number.isFinite(price) || price < 0) return null;
  return { name: draft.name.trim(), credits, price, currency: draft.currency, limits };
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="grid gap-1 text-xs font-semibold">{label}{children}{hint && <span className={`${hintText} font-normal`}>{hint}</span>}</label>;
}

function LimitInputs({ values, onChange, defaults }: { values: Record<LimitKey, string>; onChange: (next: Record<LimitKey, string>) => void; defaults?: Record<LimitKey, string> }) {
  const t = useTranslations("OwnerMembership");
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {LIMIT_KEYS.map((key) => (
        <Field key={key} label={t(`limit.${key}`)}>
          <input className={`${controlClass} font-normal`} type="number" min={0} max={LIMIT_MAX} step={1} inputMode="numeric" placeholder={defaults?.[key] ?? t("planDefault")} value={values[key]} onChange={(event) => onChange({ ...values, [key]: event.target.value })} />
        </Field>
      ))}
    </div>
  );
}

function PlanFields({ draft, onChange }: { draft: Draft; onChange: (next: Draft) => void }) {
  const t = useTranslations("OwnerMembership");
  return (
    <div className="grid gap-2.5">
      <Field label={t("name")}><input className={`${controlClass} font-normal`} maxLength={60} value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} /></Field>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label={t("creditsPerMonth")}><input className={`${controlClass} font-normal`} type="number" min={0} step={1} inputMode="numeric" value={draft.credits} onChange={(event) => onChange({ ...draft, credits: event.target.value })} /></Field>
        <Field label={t("price")}><input className={`${controlClass} font-normal`} type="number" min={0} step="any" inputMode="decimal" value={draft.price} onChange={(event) => onChange({ ...draft, price: event.target.value })} /></Field>
        <Field label={t("currency")}>
          <select className={`${controlClass} font-normal`} value={draft.currency} onChange={(event) => onChange({ ...draft, currency: event.target.value === "USD" ? "USD" : "ARS" })}><option value="ARS">ARS</option><option value="USD">USD</option></select>
        </Field>
      </div>
      <LimitInputs values={draft.limits} onChange={(limits) => onChange({ ...draft, limits })} />
      <p className={hintText}>{t("limitsHint")}</p>
    </div>
  );
}

function Templates({ templates, onChanged, onUnauthorized, onError }: { templates: TemplateView[]; onChanged: () => Promise<void>; onUnauthorized: () => void; onError: (message: string) => void }) {
  const t = useTranslations("OwnerMembership");
  const { errorText, formatNumber } = useOwnerFormat();
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(call: () => Promise<OwnerResult<unknown>>) {
    setBusy(true);
    const result = await call();
    setBusy(false);
    if (isUnauthorized(result.status)) return onUnauthorized();
    if (!result.ok) return onError(errorText(result.data.error, t("saveError")));
    setEditing(null);
    await onChanged();
  }
  const spec = editing ? specOf(editing.draft) : null;

  return (
    <div className="grid gap-2.5 rounded-lg border border-(color:--line) p-3" role="group" aria-label={t("templates")}>
      <h4 className="m-0 text-xs font-semibold">{t("templates")}</h4>
      {templates.length === 0 && !editing && <p className={mutedText}>{t("noTemplates")}</p>}
      {templates.map((template) => (
        <div key={template.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span><strong>{template.name}</strong> · {formatNumber(template.credits)} {t("creditsShort")} · {formatNumber(template.price)} {template.currency}</span>
          <span className="flex gap-1.5">
            <button className={`${ghostButton} ${smallButton}`} type="button" disabled={busy} onClick={() => setEditing({ id: template.id, draft: draftOf(template) })}>{t("edit")}</button>
            <button className={`${dangerButton} ${smallButton}`} type="button" disabled={busy} onClick={() => void run(() => ownerFetch(`/api/owner/plan-templates/${encodeURIComponent(template.id)}`, { method: "DELETE" }))}>{t("delete")}</button>
          </span>
        </div>
      ))}
      {editing ? (
        <div className="grid gap-2.5">
          <PlanFields draft={editing.draft} onChange={(draft) => setEditing({ ...editing, draft })} />
          <div className="flex gap-2">
            <button className={primaryButton} type="button" disabled={busy || !spec} onClick={() => spec && void run(() => ownerFetch(editing.id ? `/api/owner/plan-templates/${encodeURIComponent(editing.id)}` : "/api/owner/plan-templates", { method: editing.id ? "PATCH" : "POST", body: spec }))}>{t("saveTemplate")}</button>
            <button className={ghostButton} type="button" disabled={busy} onClick={() => setEditing(null)}>{t("back")}</button>
          </div>
        </div>
      ) : (
        <div><button className={`${ghostButton} ${smallButton}`} type="button" onClick={() => setEditing({ id: null, draft: blankDraft() })}>{t("newTemplate")}</button></div>
      )}
    </div>
  );
}

export default function MembershipManager({ userId, onChanged, onUnauthorized, onAction }: { userId: string; onChanged: () => void; onUnauthorized: () => void; onAction?: (message: string) => void }) {
  const t = useTranslations("OwnerMembership");
  const { errorText, formatNumber } = useOwnerFormat();
  const [data, setData] = useState<Load | null>(null);
  const [mode, setMode] = useState<"idle" | "assign" | "edit" | "templates">("idle");
  const [preset, setPreset] = useState("starter");
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [billing, setBilling] = useState<BillingMode>("manual");
  const [periodEnd, setPeriodEnd] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [link, setLink] = useState("");

  const load = useCallback(async () => {
    const result = await ownerFetch<Load>(`/api/owner/memberships?userId=${encodeURIComponent(userId)}`);
    if (isUnauthorized(result.status)) return onUnauthorized();
    if (result.ok) setData(result.data);
    else setNotice({ kind: "error", text: errorText(result.data.error, t("loadError")) });
  }, [userId, onUnauthorized, errorText, t]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
  useEffect(() => { void load(); }, [load]);

  const membership = data?.membership ?? null;
  const live = membership !== null && membership.status !== "creating" && membership.status !== "canceled";
  const effective = membership ? resolveEntitlements({ plan_id: membership.planId, custom_limits: membership.limits }) : null;
  const catalogDefaults = membership ? resolveEntitlements({ plan_id: membership.planId }) : null;
  const show = (value: number) => (Number.isFinite(value) ? formatNumber(value) : t("unlimited"));
  const standard = preset === "starter" || preset === "growth";

  const choosePreset = (value: string) => {
    setPreset(value);
    const template = data?.templates.find((item) => `tpl:${item.id}` === value);
    if (template) setDraft(draftOf(template));
    else if (value === "custom") setDraft(blankDraft());
  };

  async function submit(call: () => Promise<OwnerResult<{ checkoutUrl?: string }>>, success: string) {
    setBusy(true);
    setNotice(null);
    const result = await call();
    setBusy(false);
    if (isUnauthorized(result.status)) return onUnauthorized();
    if (!result.ok) return setNotice({ kind: "error", text: errorText(result.data.error, t("saveError")) });
    setNotice({ kind: "ok", text: success });
    setLink(result.data.checkoutUrl ?? "");
    setMode("idle");
    onAction?.(success);
    await load();
    onChanged();
  }

  function assign() {
    const spec = standard ? null : specOf(draft);
    if (!standard && !spec) return setNotice({ kind: "error", text: t("invalidForm") });
    const templateId = preset.startsWith("tpl:") ? preset.slice(4) : undefined;
    void submit(() => ownerFetch<{ checkoutUrl?: string }>("/api/owner/memberships", {
      method: "POST",
      body: { userId, billing, ...(periodEnd && billing === "manual" ? { periodEnd } : {}), ...(endsAt && billing === "manual" ? { endsAt } : {}), ...(standard ? { kind: "standard", planId: preset } : { kind: "custom", spec, ...(templateId ? { templateId } : {}) }) },
    }), billing === "mercadopago" ? t("linkCreated") : t("assigned"));
  }

  function saveEdit() {
    const limits = limitsOf(draft.limits);
    const credits = Number(draft.credits);
    if (!membership || !limits || !Number.isInteger(credits) || credits < 0) return setNotice({ kind: "error", text: t("invalidForm") });
    void submit(() => ownerFetch<{ checkoutUrl?: string }>(`/api/owner/memberships/${encodeURIComponent(membership.id)}`, {
      method: "PATCH",
      body: { credits, limits, ...(membership.billing === "manual" ? { periodEnd: periodEnd || undefined, endsAt: endsAt || null } : {}) },
    }), t("updated"));
  }

  const openEdit = () => {
    if (!membership) return;
    setDraft({ ...blankDraft(), name: membership.planName, credits: String(membership.monthlyCredits), limits: fromLimits(membership.limits) });
    setPeriodEnd(membership.periodEnd);
    setEndsAt(membership.endsAt);
    setNotice(null);
    setMode("edit");
  };
  const openAssign = () => { setPreset("starter"); setBilling("manual"); setPeriodEnd(""); setEndsAt(""); setDraft(blankDraft()); setNotice(null); setLink(""); setMode("assign"); };

  if (!data) return notice ? <p className={errorBox} role="alert">{notice.text}</p> : null;

  return (
    <div className="grid gap-2.5 border-t border-(color:--line) pt-2.5" data-testid="membership-manager">
      {notice && <p className={notice.kind === "ok" ? okBox : errorBox} role={notice.kind === "ok" ? "status" : "alert"}>{notice.text}</p>}

      {membership && effective && catalogDefaults && (
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs" aria-label={t("details")}>
          <dt className={mutedText}>{t("plan")}</dt><dd className="m-0 font-semibold">{membership.planName}{membership.expired ? ` · ${t("expired")}` : ""}</dd>
          <dt className={mutedText}>{t("billing")}</dt><dd className="m-0">{membership.billing === "manual" ? t("billingManual") : t("billingMp")}</dd>
          <dt className={mutedText}>{t("price")}</dt><dd className="m-0">{formatNumber(membership.price)} {membership.currency} · {formatNumber(membership.monthlyCredits)} {t("creditsShort")}</dd>
          {membership.billing === "manual" && <><dt className={mutedText}>{t("renewal")}</dt><dd className="m-0">{membership.periodEnd || "—"}</dd><dt className={mutedText}>{t("endsAt")}</dt><dd className="m-0">{membership.endsAt || t("noEnd")}</dd></>}
          {LIMIT_KEYS.map((key) => (
            <div key={key} className="contents"><dt className={mutedText}>{t(`limit.${key}`)}</dt><dd className="m-0">{show(effective[key])}{membership.limits[key] === undefined ? ` (${t("planDefault")})` : ""}</dd></div>
          ))}
        </dl>
      )}
      {membership?.status === "creating" && membership.checkoutUrl && (
        <div className="grid gap-1.5">
          <p className={hintText}>{t("awaitingPayment")}</p>
          <input className={controlClass} readOnly aria-label={t("paymentLink")} value={membership.checkoutUrl} onFocus={(event) => event.currentTarget.select()} />
          <div><button className={`${ghostButton} ${smallButton}`} type="button" onClick={() => void navigator.clipboard?.writeText(membership.checkoutUrl)}>{t("copyLink")}</button></div>
        </div>
      )}
      {link && !membership?.checkoutUrl && <p className={hintText}>{link}</p>}

      {mode === "idle" && (
        <div className="flex flex-wrap gap-2">
          {!live && membership?.status !== "creating" && <button className={primaryButton} type="button" onClick={openAssign}>{t("assign")}</button>}
          {membership?.status === "creating" && <button className={ghostButton} type="button" onClick={openAssign}>{t("newLink")}</button>}
          {live && <button className={ghostButton} type="button" onClick={openEdit}>{t("editLimits")}</button>}
          <button className={ghostButton} type="button" onClick={() => setMode("templates")}>{t("templates")}</button>
        </div>
      )}

      {mode === "assign" && (
        <form className="grid gap-2.5" onSubmit={(event) => { event.preventDefault(); assign(); }} aria-label={t("assign")}>
          <Field label={t("preset")}>
            <select className={`${controlClass} font-normal`} value={preset} onChange={(event) => choosePreset(event.target.value)}>
              {subscriptionPlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
              {data.templates.map((template) => <option key={template.id} value={`tpl:${template.id}`}>{t("templateOption", { name: template.name })}</option>)}
              <option value="custom">{t("custom")}</option>
            </select>
          </Field>
          {!standard && <PlanFields draft={draft} onChange={setDraft} />}
          <fieldset className="m-0 grid gap-1.5 border-0 p-0 text-xs">
            <legend className="mb-1 font-semibold">{t("billing")}</legend>
            <label className="inline-flex items-center gap-1.5"><input className="size-4 accent-(--ash-900)" type="radio" name="billing" checked={billing === "manual"} onChange={() => setBilling("manual")} /> {t("billingManualLong")}</label>
            <label className="inline-flex items-center gap-1.5"><input className="size-4 accent-(--ash-900)" type="radio" name="billing" checked={billing === "mercadopago"} onChange={() => setBilling("mercadopago")} /> {t("billingMpLong")}</label>
            {billing === "mercadopago" && !standard && draft.currency !== "ARS" && <span className={hintText}>{t("mpArsOnly")}</span>}
          </fieldset>
          {billing === "manual" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label={t("renewal")} hint={t("renewalHint")}><input className={`${controlClass} font-normal`} type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} /></Field>
              <Field label={t("endsAt")} hint={t("endsAtHint")}><input className={`${controlClass} font-normal`} type="date" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} /></Field>
            </div>
          )}
          <div className="flex gap-2">
            <button className={primaryButton} type="submit" disabled={busy}>{busy ? t("saving") : billing === "mercadopago" ? t("createLink") : t("assignNow")}</button>
            <button className={ghostButton} type="button" disabled={busy} onClick={() => setMode("idle")}>{t("back")}</button>
          </div>
        </form>
      )}

      {mode === "edit" && membership && (
        <form className="grid gap-2.5" onSubmit={(event) => { event.preventDefault(); saveEdit(); }} aria-label={t("editLimits")}>
          <Field label={t("creditsPerMonth")}><input className={`${controlClass} font-normal`} type="number" min={0} step={1} inputMode="numeric" value={draft.credits} onChange={(event) => setDraft({ ...draft, credits: event.target.value })} /></Field>
          <LimitInputs values={draft.limits} onChange={(limits) => setDraft({ ...draft, limits })} defaults={catalogDefaults ? Object.fromEntries(LIMIT_KEYS.map((key) => [key, Number.isFinite(catalogDefaults[key]) ? String(catalogDefaults[key]) : String(LIMIT_MAX)])) as Record<LimitKey, string> : undefined} />
          <p className={hintText}>{t("limitsHint")}</p>
          {membership.billing === "manual" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label={t("renewal")}><input className={`${controlClass} font-normal`} type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} /></Field>
              <Field label={t("endsAt")} hint={t("endsAtHint")}><input className={`${controlClass} font-normal`} type="date" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} /></Field>
            </div>
          )}
          <div className="flex gap-2">
            <button className={primaryButton} type="submit" disabled={busy}>{busy ? t("saving") : t("save")}</button>
            <button className={ghostButton} type="button" disabled={busy} onClick={() => setMode("idle")}>{t("back")}</button>
          </div>
        </form>
      )}

      {mode === "templates" && (
        <>
          <Templates templates={data.templates} onChanged={load} onUnauthorized={onUnauthorized} onError={(text) => setNotice({ kind: "error", text })} />
          <div><button className={ghostButton} type="button" onClick={() => setMode("idle")}>{t("back")}</button></div>
        </>
      )}
    </div>
  );
}
