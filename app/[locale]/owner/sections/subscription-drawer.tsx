"use client";

import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, Search, X } from "lucide-react";
import { LIMIT_KEYS, LIMIT_MAX, type BillingMode, type CustomLimits } from "@/lib/membership";
import { blankDraft, draftOfPlan, draftOfValues, isCatalogDraft, parseDraft, type DraftErrors, type FieldError, type LimitKey, type PlanDraft } from "@/lib/owner-subscription-form";
import { subscriptionPlans } from "@/lib/plans";
import type { TemplateView } from "@/lib/server/membership";
import { CrmDrawer } from "../../crm/crm-drawer";
import { controlClass, ghostButton, hintText, iconButton, isUnauthorized, mutedText, ownerFetch, primaryButton, useOwnerFormat } from "../ui";

export type Subscription = {
  id: string;
  userId: string;
  userEmail: string;
  planId: string;
  planName?: string;
  status: string;
  billing?: BillingMode;
  priceArs: number;
  priceUsd?: number;
  monthlyCredits: number;
  limits?: CustomLimits;
  periodEnd?: string;
  endsAt?: string;
  templateId?: string;
  checkoutUrl?: string;
  externalReference: string;
  isDemo: boolean;
  created: string;
};
export type DrawerMode = { kind: "create" } | { kind: "edit"; row: Subscription; focusPlan?: boolean };
type UserHit = { id: string; email: string; name?: string };
type Created = { membership?: unknown; checkoutUrl?: string };

const ERROR_RED = "text-[#8a1c12]";
const errorBorder = "border-[#8a1c12]!";
const KEEP = "keep";
const standardIds = subscriptionPlans.map((plan) => plan.id);
const SEARCH_MIN = 2;

function FieldBox({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-xs font-semibold">{label}</label>
      {children}
      {error && <span id={`${id}-error`} className={`text-[11px] font-semibold ${ERROR_RED}`}>{error}</span>}
      {hint && <span id={`${id}-hint`} className={hintText}>{hint}</span>}
    </div>
  );
}
function Input({ id, error, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { id: string; error?: boolean; hint?: boolean }) {
  return <input id={id} className={`${controlClass} font-normal ${error ? errorBorder : ""}`} aria-invalid={error || undefined} aria-describedby={[error ? `${id}-error` : "", hint ? `${id}-hint` : ""].filter(Boolean).join(" ") || undefined} {...props} />;
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-2.5">
      <h3 id={id} className="m-0 border-b border-(color:--ash-150) pb-1.5 text-[11px] font-semibold tracking-wide text-(color:--muted) uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** Email search over the existing owner users list (GET /api/owner/users?q=). Debounced, ignores stale answers. */
function UserPicker({ value, onChange, error }: { value: UserHit | null; onChange: (user: UserHit | null) => void; error?: string }) {
  const t = useTranslations("Owner.subscriptions");
  const { errorText } = useOwnerFormat();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<{ status: "idle" | "loading" | "error" | "done"; hits: UserHit[] }>({ status: "idle", hits: [] });
  const request = useRef(0);
  const id = useId();

  useEffect(() => {
    const text = query.trim();
    if (text.length < SEARCH_MIN) return;
    const timer = window.setTimeout(async () => {
      const current = ++request.current;
      setState((previous) => ({ ...previous, status: "loading" }));
      const result = await ownerFetch<{ items?: UserHit[] }>(`/api/owner/users?${new URLSearchParams({ q: text, perPage: "6" })}`);
      if (current !== request.current) return;
      setState(result.ok ? { status: "done", hits: result.data.items ?? [] } : { status: "error", hits: [] });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-(color:--ash-300) bg-(--ash-50) px-3 py-2">
        <span className="min-w-0 break-all text-[13px] font-semibold" data-testid="picked-user">{value.email}</span>
        <button className={`${ghostButton} min-h-9 shrink-0 px-2.5`} type="button" onClick={() => { onChange(null); setQuery(""); setState({ status: "idle", hits: [] }); }}>{t("userChange")}</button>
      </div>
    );
  }
  const searching = query.trim().length >= SEARCH_MIN;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="sr-only">{t("userSearch")}</label>
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 text-(color:--ash-600)" size={15} aria-hidden="true" />
        <input id={id} className={`${controlClass} pl-[33px] font-normal ${error ? errorBorder : ""}`} type="search" autoComplete="off" placeholder={t("userSearch")} value={query} aria-invalid={error ? true : undefined} aria-describedby={`${id}-help`} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <p id={`${id}-help`} className={searching && state.status === "done" && state.hits.length === 0 ? mutedText : hintText} role="status">
        {!searching ? t("userSearchHint") : state.status === "loading" ? t("userSearching") : state.status === "error" ? errorText(undefined, t("userSearchError")) : state.hits.length === 0 ? t("userNone") : ""}
      </p>
      {searching && state.status === "done" && state.hits.length > 0 && (
        <ul className="m-0 grid list-none gap-1 p-0" aria-label={t("userSearch")}>
          {state.hits.map((hit) => (
            <li key={hit.id}>
              <button className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border border-(color:--line) bg-(--paper) px-3 text-left text-[13px] hover:bg-(--ash-50) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(color:--ash-800)" type="button" onClick={() => onChange(hit)}>
                <span className="min-w-0 break-all">{hit.email}{hit.name ? <span className={`${mutedText} ml-1.5`}>{hit.name}</span> : null}</span>
                <span className="shrink-0 text-[11px] font-semibold text-(color:--ash-700)">{t("userPick")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <span className={`text-[11px] font-semibold ${ERROR_RED}`}>{error}</span>}
    </div>
  );
}

export function SubscriptionDrawer({ mode, onClose, onSaved, onUnauthorized }: { mode: DrawerMode; onClose: () => void; onSaved: (message: string) => void; onUnauthorized: () => void }) {
  const t = useTranslations("Owner.subscriptions");
  const m = useTranslations("OwnerMembership");
  const { errorText, planName } = useOwnerFormat();
  const edit = mode.kind === "edit" ? mode.row : null;
  // Name shown for a stored plan: its own label, else the catalog/i18n name of the plan id.
  const currentValues = (row: Subscription) => ({ name: row.planName && row.planName !== row.planId ? row.planName : planName(row.planId), credits: row.monthlyCredits, priceArs: row.priceArs, priceUsd: row.priceUsd ?? 0, limits: row.limits ?? {} });
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;

  const [templates, setTemplates] = useState<TemplateView[]>([]);
  const [preset, setPreset] = useState(edit ? KEEP : "starter");
  const [draft, setDraft] = useState<PlanDraft>(() => (edit
    ? draftOfValues(currentValues(edit))
    : draftOfPlan(subscriptionPlans[0])));
  const [user, setUser] = useState<UserHit | null>(null);
  const [billing, setBilling] = useState<BillingMode>(edit?.billing ?? "manual");
  const [periodEnd, setPeriodEnd] = useState(edit?.periodEnd ?? "");
  const [endsAt, setEndsAt] = useState(edit?.endsAt ?? "");
  const [saveTemplate, setSaveTemplate] = useState(false);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [userError, setUserError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // The native modal focuses its first control (close button) when it opens: move focus to the field the owner came for.
  const bodyRef = useRef<HTMLDivElement>(null);
  const focusPlan = mode.kind === "edit" && mode.focusPlan === true;
  useEffect(() => {
    if (edit && !focusPlan) return;
    bodyRef.current?.querySelector<HTMLElement>(focusPlan ? "select" : "input[type=search]")?.focus();
  }, [edit, focusPlan]);

  useEffect(() => {
    let live = true;
    void ownerFetch<{ items?: TemplateView[] }>("/api/owner/plan-templates").then((result) => {
      if (!live) return;
      if (isUnauthorized(result.status)) return onUnauthorized();
      if (result.ok) setTemplates(result.data.items ?? []);
      else setFailure(errorText(result.data.error, t("loadTemplatesError")));
    });
    return () => { live = false; };
  }, [onUnauthorized, errorText, t]);

  const lockedPrice = edit !== null && edit.billing === "mercadopago";
  const set = (patch: Partial<PlanDraft>) => setDraft((previous) => ({ ...previous, ...patch }));
  const fieldError = (name: keyof DraftErrors) => (errors[name] ? t(`fieldError.${errors[name] as FieldError}`) : undefined);

  function choosePreset(value: string) {
    setPreset(value);
    setErrors({});
    if (value === KEEP && edit) {
      setDraft(draftOfValues(currentValues(edit)));
      return;
    }
    const plan = subscriptionPlans.find((item) => item.id === value);
    const template = templates.find((item) => `tpl:${item.id}` === value);
    if (plan) setDraft(draftOfPlan(plan));
    else if (template) setDraft(draftOfValues({ name: template.name, credits: template.credits, priceArs: template.currency === "ARS" ? template.price : 0, priceUsd: template.priceUsd, limits: template.limits }));
    else setDraft({ ...blankDraft(), name: "" });
    // Keep the ARS price of a Mercado Pago subscription: it is not editable.
    if (lockedPrice && edit) setDraft((previous) => ({ ...previous, priceArs: String(edit.priceArs) }));
  }

  async function submit() {
    setFailure("");
    const parsed = parseDraft(draft, edit ? edit.billing ?? "manual" : billing);
    const noUser = !edit && !user;
    setUserError(noUser);
    if (!parsed.ok || noUser) {
      setErrors(parsed.ok ? {} : parsed.errors);
      setFailure(t("fixErrors"));
      return;
    }
    setErrors({});
    const { spec } = parsed;
    const asStandard = standardIds.includes(preset) && isCatalogDraft(draft, preset);
    const manual = (edit ? edit.billing ?? "manual" : billing) === "manual";
    setBusy(true);
    let result;
    if (edit) {
      const planChanged = preset !== KEEP;
      result = await ownerFetch<Created>(`/api/owner/memberships/${encodeURIComponent(edit.id)}`, {
        method: "PATCH",
        body: {
          name: spec.name,
          credits: spec.credits,
          limits: spec.limits,
          priceUsd: spec.priceUsd ?? 0,
          ...(manual ? { price: spec.currency === "ARS" ? spec.price : 0, periodEnd: periodEnd || undefined, endsAt: endsAt || null } : {}),
          ...(planChanged ? { planId: asStandard ? preset : "custom" } : {}),
        },
      });
    } else {
      result = await ownerFetch<Created>("/api/owner/memberships", {
        method: "POST",
        body: {
          userId: user?.id,
          billing,
          ...(manual ? { ...(periodEnd ? { periodEnd } : {}), ...(endsAt ? { endsAt } : {}) } : {}),
          ...(asStandard ? { kind: "standard", planId: preset } : { kind: "custom", spec, ...(preset.startsWith("tpl:") ? { templateId: preset.slice(4) } : {}) }),
        },
      });
    }
    if (isUnauthorized(result.status)) { setBusy(false); return onUnauthorized(); }
    if (!result.ok) {
      setBusy(false);
      return setFailure(errorText(result.data.error, t("saveError")));
    }
    let message = edit ? t("updated") : result.data.checkoutUrl ? t("linkCreated") : t("created");
    if (!edit && saveTemplate && !asStandard) {
      const saved = await ownerFetch("/api/owner/plan-templates", { method: "POST", body: spec });
      if (!saved.ok) message = t("templateFailed", { error: errorText(saved.data.error, t("saveError")) });
    }
    setBusy(false);
    onSaved(message);
    if (result.data.checkoutUrl) setLink(result.data.checkoutUrl);
    else onClose();
  }

  const title = edit ? t("editTitle") : t("createTitle");
  const showScratchSave = !edit && !(standardIds.includes(preset) && isCatalogDraft(draft, preset));

  return (
    <CrmDrawer label={title} onClose={onClose}>
      <div ref={bodyRef} className="flex h-full flex-col" data-testid="subscription-drawer">
        <header className="flex items-start justify-between gap-3 border-b border-(color:--line) px-5 py-4">
          <div className="min-w-0">
            <h2 className="m-0 text-[17px] font-semibold tracking-tight">{title}</h2>
            {edit && <p className={`${mutedText} m-0 mt-0.5 break-all`}>{edit.userEmail} · {edit.billing === "mercadopago" ? t("billingMp") : t("billingManual")}</p>}
          </div>
          <button className={iconButton} type="button" aria-label={t("closeDrawer")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
        </header>

        {link ? (
          <div className="grid flex-1 content-start gap-3 overflow-y-auto px-5 py-4" data-testid="payment-link-panel">
            <p className="m-0 text-[13px] font-semibold">{t("linkCreated")}</p>
            <p className={hintText}>{m("awaitingPayment")}</p>
            <input className={controlClass} readOnly aria-label={m("paymentLink")} value={link} onFocus={(event) => event.currentTarget.select()} />
            <div><button className={`${ghostButton} gap-1.5`} type="button" onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true); }}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? t("linkCopied") : m("copyLink")}</button></div>
          </div>
        ) : (
          <form id={fieldId("form")} className="grid flex-1 content-start gap-5 overflow-y-auto px-5 py-4" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            {!edit && (
              <Section title={t("sectionUser")}>
                <UserPicker value={user} onChange={(next) => { setUser(next); setUserError(false); }} error={userError ? t("userRequired") : undefined} />
              </Section>
            )}

            <Section title={t("sectionPlan")}>
              <FieldBox id={fieldId("preset")} label={t("basePlan")}>
                <select id={fieldId("preset")} className={`${controlClass} font-normal`} value={preset} onChange={(event) => choosePreset(event.target.value)}>
                  {edit && <option value={KEEP}>{currentValues(edit).name}</option>}
                  {subscriptionPlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
                  {templates.map((template) => <option key={template.id} value={`tpl:${template.id}`}>{m("templateOption", { name: template.name })}</option>)}
                  <option value="custom">{t("fromScratch")}</option>
                </select>
              </FieldBox>
              <FieldBox id={fieldId("name")} label={t("planName")} error={fieldError("name")}>
                <Input id={fieldId("name")} maxLength={60} value={draft.name} error={Boolean(errors.name)} onChange={(event) => set({ name: event.target.value })} />
              </FieldBox>
            </Section>

            <Section title={t("sectionPrice")}>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <FieldBox id={fieldId("ars")} label={t("priceArsLabel")} error={fieldError("priceArs")} hint={lockedPrice ? t("priceLocked") : t("priceArsHint")}>
                  <Input id={fieldId("ars")} type="number" min={0} step={1} inputMode="numeric" value={draft.priceArs} disabled={lockedPrice} hint error={Boolean(errors.priceArs)} onChange={(event) => set({ priceArs: event.target.value })} />
                </FieldBox>
                <FieldBox id={fieldId("usd")} label={t("priceUsdLabel")} error={fieldError("priceUsd")} hint={t("priceUsdHint")}>
                  <Input id={fieldId("usd")} type="number" min={0} step="any" inputMode="decimal" value={draft.priceUsd} hint error={Boolean(errors.priceUsd)} onChange={(event) => set({ priceUsd: event.target.value })} />
                </FieldBox>
              </div>
            </Section>

            <Section title={t("sectionLimits")}>
              <FieldBox id={fieldId("credits")} label={t("creditsLabel")} error={fieldError("credits")}>
                <Input id={fieldId("credits")} type="number" min={0} max={LIMIT_MAX} step={1} inputMode="numeric" value={draft.credits} error={Boolean(errors.credits)} onChange={(event) => set({ credits: event.target.value })} />
              </FieldBox>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {LIMIT_KEYS.map((key: LimitKey) => (
                  <FieldBox key={key} id={fieldId(key)} label={m(`limit.${key}`)} error={fieldError(key)}>
                    <Input id={fieldId(key)} type="number" min={0} max={LIMIT_MAX} step={1} inputMode="numeric" placeholder={m("planDefault")} value={draft.limits[key]} error={Boolean(errors[key])} onChange={(event) => set({ limits: { ...draft.limits, [key]: event.target.value } })} />
                  </FieldBox>
                ))}
              </div>
              <p className={hintText}>{m("limitsHint")}</p>
            </Section>

            <Section title={t("sectionBilling")}>
              {!edit && (
                <fieldset className="m-0 grid gap-1.5 border-0 p-0 text-xs">
                  <legend className="sr-only">{t("billingTitle")}</legend>
                  <label className="inline-flex items-center gap-1.5"><input className="size-4 accent-(--ash-900)" type="radio" name={fieldId("billing")} checked={billing === "manual"} onChange={() => setBilling("manual")} /> {m("billingManualLong")}</label>
                  <label className="inline-flex items-center gap-1.5"><input className="size-4 accent-(--ash-900)" type="radio" name={fieldId("billing")} checked={billing === "mercadopago"} onChange={() => setBilling("mercadopago")} /> {m("billingMpLong")}</label>
                </fieldset>
              )}
              {(edit ? edit.billing !== "mercadopago" : billing === "manual") && (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <FieldBox id={fieldId("renewal")} label={m("renewal")} hint={m("renewalHint")}><Input id={fieldId("renewal")} type="date" hint value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} /></FieldBox>
                  <FieldBox id={fieldId("ends")} label={m("endsAt")} hint={m("endsAtHint")}><Input id={fieldId("ends")} type="date" hint value={endsAt} onChange={(event) => setEndsAt(event.target.value)} /></FieldBox>
                </div>
              )}
              {showScratchSave && (
                <label className="inline-flex items-start gap-1.5 text-xs"><input className="mt-0.5 size-4 accent-(--ash-900)" type="checkbox" checked={saveTemplate} onChange={(event) => setSaveTemplate(event.target.checked)} /><span><span className="font-semibold">{t("saveAsTemplate")}</span><span className={`${hintText} block`}>{t("saveAsTemplateHint")}</span></span></label>
              )}
            </Section>
            {failure && <p className="m-0 rounded-lg border border-(color:--ash-400) bg-(--ash-50) px-3 py-2.5 text-xs leading-snug" role="alert">{failure}</p>}
          </form>
        )}

        <footer className="flex flex-wrap gap-2 border-t border-(color:--line) bg-(--paper) px-5 py-3">
          {link ? (
            <button className={primaryButton} type="button" onClick={onClose}>{t("done")}</button>
          ) : (
            <>
              <button className={primaryButton} type="submit" form={fieldId("form")} disabled={busy}>{busy ? m("saving") : edit ? t("save") : billing === "mercadopago" ? t("createLink") : t("create")}</button>
              <button className={ghostButton} type="button" disabled={busy} onClick={onClose}>{t("back")}</button>
            </>
          )}
        </footer>
      </div>
    </CrmDrawer>
  );
}
