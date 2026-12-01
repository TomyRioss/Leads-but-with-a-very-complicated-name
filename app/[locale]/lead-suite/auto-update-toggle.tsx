"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { FaWhatsapp } from "react-icons/fa";
import { useActiveBusinessId } from "@/app/active-business";

type Pref = { enabled: boolean; available: boolean };
type State = { status: "loading" } | { status: "ready"; pref: Pref; saving: boolean; error: string | null };

/** "Actualización Automática" de Contactados: el cron diario (08:00 ART) revisa las respuestas de WhatsApp. */
export function AutoUpdateToggle() {
  const t = useTranslations("leadSuite.autoUpdate");
  const hintId = useId();
  const [state, setState] = useState<State>({ status: "loading" });
  // La disponibilidad depende de la sesión de WhatsApp del negocio activo: al cambiar de negocio se vuelve a consultar.
  const businessId = useActiveBusinessId();
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setState({ status: "loading" });
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/lead-suite/auto-update", { cache: "no-store" });
        const body = await response.json().catch(() => null) as Partial<Pref> | null;
        if (cancelled) return;
        const pref = response.ok && body ? { enabled: body.enabled === true, available: body.available === true } : { enabled: false, available: false };
        setState({ status: "ready", pref, saving: false, error: null });
      } catch {
        if (!cancelled) setState({ status: "ready", pref: { enabled: false, available: false }, saving: false, error: null });
      }
    })();
    return () => { cancelled = true; };
  }, [businessId]);

  async function toggle(enabled: boolean) {
    if (state.status !== "ready") return;
    const previous = state.pref;
    setState({ status: "ready", pref: { ...previous, enabled }, saving: true, error: null });
    try {
      const response = await fetch("/api/lead-suite/auto-update", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const body = await response.json().catch(() => null) as Partial<Pref> | null;
      if (!response.ok || typeof body?.enabled !== "boolean") throw new Error(response.status === 503 ? "unavailable" : "save");
      setState({ status: "ready", pref: { enabled: body.enabled, available: true }, saving: false, error: null });
    } catch (error) {
      setState({ status: "ready", pref: previous, saving: false, error: t(error instanceof Error && error.message === "unavailable" ? "unavailable" : "saveError") });
    }
  }

  const ready = state.status === "ready";
  const pref = ready ? state.pref : { enabled: false, available: true };
  const disabled = !ready || state.saving || !pref.available;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[10px] border border-(color:--line) bg-(--paper) px-4 py-2" data-testid="auto-update">
      <label className={`full-data-toggle${disabled ? " cursor-not-allowed" : ""}`}>
        <input type="checkbox" role="switch" className="peer" checked={pref.enabled} disabled={disabled} aria-describedby={hintId} onChange={(event) => void toggle(event.target.checked)} />
        <span className="full-data-track peer-disabled:opacity-60" aria-hidden="true" />
        <span className="inline-flex items-center gap-1.5 rounded-full bg-(--lime) px-3 py-1 text-(color:--ink)">
          <FaWhatsapp aria-hidden="true" className="shrink-0" size={15} />
          {t("label")}
        </span>
      </label>
      <p id={hintId} className="m-0 min-w-0 flex-1 basis-60 text-[13px] text-(color:--muted)">
        {ready && !pref.available ? t("unavailable") : t("hint")}
      </p>
      {ready && state.error && <p role="alert" className="m-0 w-full text-[13px] font-semibold text-(color:--ink)">{state.error}</p>}
    </div>
  );
}
