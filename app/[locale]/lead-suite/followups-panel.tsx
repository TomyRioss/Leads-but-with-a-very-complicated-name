"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarClock, Lock } from "lucide-react";
import { useActiveBusinessId } from "@/app/active-business";
import { FOCUS } from "@/app/workspace/workspace-ui";
import { Link } from "@/i18n/navigation";
import { DEFAULT_FOLLOWUP_TIMEZONE, type FollowupRule, type FollowupRuleInput, type FollowupState } from "@/lib/followups";

type View = { status: "loading" } | { status: "ready"; data: FollowupState | null; saving: boolean; error: string | null };

const DAYS = [1, 2, 3, 4, 5, 6, 7];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const SELECT = `min-h-10 min-w-0 rounded-lg border border-(color:--line) bg-(--paper) px-2.5 text-sm text-(color:--ink) disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;

const isState = (body: unknown): body is FollowupState => !!body && typeof body === "object" && "rule" in body && "limits" in body && Array.isArray((body as FollowupState).rule?.steps);

/** "Seguimiento automático" de Lead Suite: Leadtita reenvía un mensaje a los contactados que no respondieron, hasta 7 días después del primer contacto. */
export function FollowupsPanel() {
  const t = useTranslations("leadSuite.followups");
  const uid = useId();
  const [view, setView] = useState<View>({ status: "loading" });
  // Plantillas y permisos son por negocio: al cambiar de negocio se vuelve a consultar.
  const businessId = useActiveBusinessId();
  const businessRef = useRef(businessId);
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setView({ status: "loading" });
  }
  useEffect(() => { businessRef.current = businessId; }, [businessId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/lead-suite/followups", { cache: "no-store" });
        const body = await response.json().catch(() => null) as unknown;
        if (cancelled) return;
        setView({ status: "ready", data: response.ok && isState(body) && body.available ? body : null, saving: false, error: null });
      } catch {
        if (!cancelled) setView({ status: "ready", data: null, saving: false, error: null });
      }
    })();
    return () => { cancelled = true; };
  }, [businessId]);

  /** Guardado optimista: aplica `optimistic` a la regla, manda `patch` y, si falla, vuelve al estado anterior con un mensaje. */
  async function save(patch: FollowupRuleInput, optimistic: Partial<FollowupRule>) {
    if (view.status !== "ready" || !view.data || view.saving) return;
    const previous = view.data;
    const requestBusiness = businessRef.current;
    setView({ status: "ready", data: { ...previous, rule: { ...previous.rule, ...optimistic } }, saving: true, error: null });
    try {
      const response = await fetch("/api/lead-suite/followups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const body = await response.json().catch(() => null) as unknown;
      if (requestBusiness !== businessRef.current) return;
      if (!response.ok || !isState(body)) throw new Error(response.status === 403 ? "forbidden" : response.status === 503 ? "unavailable" : "save");
      setView({ status: "ready", data: body, saving: false, error: null });
    } catch (error) {
      if (requestBusiness !== businessRef.current) return;
      const key = error instanceof Error && (error.message === "forbidden" || error.message === "unavailable") ? error.message : "saveError";
      setView({ status: "ready", data: previous, saving: false, error: t(key) });
    }
  }

  const ready = view.status === "ready";
  const data = ready ? view.data : null;
  const rule = data?.rule;
  const saving = ready && view.saving;
  const unavailable = ready && !data;
  const switchDisabled = !ready || unavailable;
  const hintId = `${uid}-hint`;
  const configId = `${uid}-config`;

  function toggleEnabled(enabled: boolean) {
    if (!rule) return;
    // Primera activación: se fija la zona horaria del navegador para que la hora de envío sea la del usuario.
    const timezone = enabled && !rule.enabledAt ? Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_FOLLOWUP_TIMEZONE : undefined;
    void save({ enabled, ...(timezone ? { timezone } : {}) }, { enabled, ...(timezone ? { timezone } : {}) });
  }

  function toggleDay(day: number) {
    if (!data || !rule) return;
    const selected = rule.steps.includes(day);
    if (selected ? rule.steps.length <= 1 : rule.steps.length >= data.limits.maxSteps) return;
    const steps = (selected ? rule.steps.filter((step) => step !== day) : [...rule.steps, day]).sort((a, b) => a - b);
    void save({ steps }, { steps });
  }

  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-(color:--line) bg-(--paper) px-4 py-2" data-testid="followups">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <label className={`full-data-toggle${switchDisabled ? " cursor-not-allowed" : ""}`}>
          <input type="checkbox" role="switch" className="peer" data-testid="followups-switch" checked={rule?.enabled === true} disabled={switchDisabled} aria-describedby={hintId} aria-controls={configId} onChange={(event) => toggleEnabled(event.target.checked)} />
          <span className="full-data-track peer-disabled:opacity-60" aria-hidden="true" />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-(--lime) px-3 py-1 text-(color:--ink)">
            <CalendarClock aria-hidden="true" className="shrink-0" size={15} />
            {t("label")}
          </span>
        </label>
        <p id={hintId} className="m-0 min-w-0 flex-1 basis-60 text-[13px] text-(color:--muted)">{unavailable ? t("unavailable") : t("hint")}</p>
      </div>

      <div id={configId} className="flex flex-col gap-4 border-t border-(color:--line) pt-3 pb-1" hidden={!data || !rule?.enabled} data-testid="followups-config">
        {data && rule && (
          <>
            <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
              <legend className="mb-1 p-0 text-[13px] font-semibold text-(color:--ink)">{t("daysTitle")}</legend>
              {data.limits.configurable ? (
                <>
                  <div className="flex flex-wrap gap-2" role="group" aria-label={t("daysTitle")}>
                    {DAYS.map((day) => {
                      const selected = rule.steps.includes(day);
                      const locked = selected ? rule.steps.length <= 1 : rule.steps.length >= data.limits.maxSteps;
                      return (
                        <button key={day} type="button" aria-pressed={selected} aria-disabled={locked || undefined} onClick={() => toggleDay(day)} data-testid={`followups-day-${day}`}
                          className={`inline-flex min-h-10 min-w-[4.5rem] items-center justify-center rounded-full border px-3 text-sm font-semibold text-(color:--ink) ${selected ? "border-(color:--lime-dark) bg-(--lime)" : "border-(color:--line) bg-(--paper) hover:bg-(--ash-50)"} ${locked ? "cursor-not-allowed opacity-60" : ""} ${FOCUS}`}>
                          {t("day", { day })}
                        </button>
                      );
                    })}
                  </div>
                  <p className="m-0 text-[13px] text-(color:--muted)">{t(rule.steps.length >= data.limits.maxSteps ? "daysLimit" : "daysHelp", { max: data.limits.maxSteps })}</p>
                </>
              ) : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-(color:--line) bg-(--ash-50) px-3 text-sm font-semibold text-(color:--ink)" data-testid="followups-free-steps">
                    <Lock aria-hidden="true" className="shrink-0 text-(color:--muted)" size={14} />
                    {t("freeSteps")}
                  </span>
                  <Link href="/pricing" className={`inline-flex min-h-10 items-center rounded-lg text-sm font-semibold text-(color:--ink) underline underline-offset-4 hover:bg-(--lime) ${FOCUS}`} data-testid="followups-upgrade">{t("freeCta", { max: data.limits.maxSteps > 1 ? data.limits.maxSteps : 5 })}</Link>
                </div>
              )}
            </fieldset>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label htmlFor={`${uid}-hour`} className="text-[13px] font-semibold text-(color:--ink)">{t("hourLabel")}</label>
              <select id={`${uid}-hour`} value={rule.sendHour} className={SELECT} aria-disabled={saving || undefined} data-testid="followups-hour" onChange={(event) => { const sendHour = Number(event.target.value); void save({ sendHour }, { sendHour }); }}>
                {HOURS.map((hour) => <option key={hour} value={hour}>{`${String(hour).padStart(2, "0")}:00`}</option>)}
              </select>
              <span className="text-[13px] text-(color:--muted)" data-testid="followups-timezone">{t("timezone", { zone: rule.timezone.replace(/_/g, " ") })}</span>
            </div>

            <div className="flex flex-col gap-2">
              <p className="m-0 text-[13px] text-(color:--muted)">{t("templatesHelp")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {(["whatsapp", "gmail"] as const).map((channel) => {
                  const options = data.templates.filter((template) => template.channel === channel);
                  const current = channel === "whatsapp" ? rule.templateWhatsapp : rule.templateGmail;
                  const field = channel === "whatsapp" ? "templateWhatsapp" : "templateGmail";
                  return (
                    <div key={channel} className="flex min-w-0 flex-col gap-1">
                      <label htmlFor={`${uid}-${channel}`} className="text-[13px] font-semibold text-(color:--ink)">{t(channel === "whatsapp" ? "templateWhatsapp" : "templateGmail")}</label>
                      <select id={`${uid}-${channel}`} value={options.some((option) => option.id === current) ? current : ""} className={`${SELECT} w-full`} aria-disabled={saving || undefined} data-testid={`followups-template-${channel}`} onChange={(event) => { const value = event.target.value; void save({ [field]: value }, { [field]: value }); }}>
                        <option value="">{t("automatic")}</option>
                        {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                      </select>
                    </div>
                  );
                })}
              </div>
              <Link href="/campanas" className={`inline-flex min-h-10 w-fit items-center rounded-lg text-sm font-semibold text-(color:--ink) underline underline-offset-4 hover:bg-(--lime) ${FOCUS}`} data-testid="followups-templates-link">{t("templatesLink")}</Link>
            </div>

            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] text-(color:--muted)">
              {(["noteQuota", "noteSince", "noteChannel", "noteReply"] as const).map((key) => <li key={key}>{t(key)}</li>)}
            </ul>
          </>
        )}
      </div>

      {ready && view.error && <p role="alert" className="m-0 w-full text-[13px] font-semibold text-(color:--ink)">{view.error}</p>}
    </div>
  );
}
