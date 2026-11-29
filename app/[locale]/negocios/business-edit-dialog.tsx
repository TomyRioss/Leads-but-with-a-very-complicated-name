"use client";

import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { LoaderCircle } from "lucide-react";
import type { Business } from "@/lib/workspace/types";
import { FOCUS, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson, useErrorMessage } from "@/app/workspace/workspace-ui";

// Límites del servidor (PATCH /api/businesses/<id>).
const LIST_MAX_ITEMS = 20;
const LIST_ITEM_MAX = 300;

export const DIALOG = "fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(560px,calc(100vw-32px))] max-w-[calc(100vw-32px)] overflow-auto rounded-2xl border border-(color:--line) bg-(--paper) p-0 text-(color:--ink) shadow-[0_28px_56px_-28px_rgb(23_25_24/0.38)] backdrop:bg-(--ash-950)/40";
export const DIALOG_ERROR = "rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]";
const FIELD = `w-full rounded-lg border border-(color:--line) bg-(--paper) px-3 py-2.5 text-sm text-(color:--ink) disabled:opacity-60 ${FOCUS}`;
const FIELD_LABEL = "text-xs font-semibold text-(color:--ash-800)";

/** Modal nativo montado solo mientras está abierto: showModal al montar, close al desmontar. El navegador devuelve el foco al disparador. */
export function useModalDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; });
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // StrictMode (dev) monta, cierra y reabre: el "close" de ese cierre llega async con el modal ya abierto de nuevo; se ignora.
    const handleClose = () => { if (!dialog.open) onCloseRef.current(); };
    dialog.addEventListener("close", handleClose);
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.removeEventListener("close", handleClose);
      if (dialog.open) dialog.close();
    };
  }, []);
  return ref;
}

function toLines(value: string) {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

/** "Administrar negocio": edita la ficha con PATCH /api/businesses/<id>. */
export function BusinessEditDialog({ business, onClose, onSaved }: { business: Business; onClose: () => void; onSaved: (business: Business) => void }) {
  const t = useTranslations("Workspace.businesses");
  const errorMessage = useErrorMessage();
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: business.name,
    domain: business.domain,
    summary: business.summary,
    location: business.location,
    headline: business.headline,
    valueProps: business.valueProps.join("\n"),
    buyerSearches: business.buyerSearches.join("\n"),
  });
  const dialogRef = useModalDialog(onClose);
  const field = (key: keyof typeof form) => ({
    id: `${id}-${key}`,
    value: form[key],
    disabled: saving,
    onChange: (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value })),
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    if (!name) { setError(t("errName")); return; }
    const valueProps = toLines(form.valueProps);
    const buyerSearches = toLines(form.buyerSearches);
    if ([valueProps, buyerSearches].some((list) => list.length > LIST_MAX_ITEMS || list.some((item) => item.length > LIST_ITEM_MAX))) {
      setError(t("errListLimit"));
      return;
    }
    setSaving(true);
    setError("");
    const result = await requestJson<{ business: Business }>(`/api/businesses/${encodeURIComponent(business.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        name,
        domain: form.domain.trim(),
        summary: form.summary.trim(),
        location: form.location.trim(),
        headline: form.headline.trim(),
        valueProps,
        buyerSearches,
      }),
    });
    setSaving(false);
    if (result.ok && result.data.business) onSaved(result.data.business);
    else setError(errorMessage(result.ok ? "" : result.error, result.status, t("errSave")));
  }

  const titleId = `${id}-title`;
  const hintId = `${id}-hint`;
  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className={DIALOG} onCancel={(event) => { if (saving) event.preventDefault(); }}>
      <form onSubmit={submit} className="grid grid-cols-1 gap-4 p-5 sm:p-6">
        <h2 id={titleId} className="text-xl font-semibold tracking-tight">{t("editTitle")}<span className="text-(color:--lime-dark)" aria-hidden="true">.</span></h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label htmlFor={`${id}-name`} className="grid gap-1.5">
            <span className={FIELD_LABEL}>{t("fieldName")}</span>
            <input {...field("name")} className={FIELD} required maxLength={200} autoComplete="organization" />
          </label>
          <label htmlFor={`${id}-domain`} className="grid gap-1.5">
            <span className={FIELD_LABEL}>{t("fieldDomain")}</span>
            <input {...field("domain")} className={FIELD} maxLength={255} inputMode="url" autoComplete="url" />
          </label>
        </div>
        <label htmlFor={`${id}-summary`} className="grid gap-1.5">
          <span className={FIELD_LABEL}>{t("fieldSummary")}</span>
          <textarea {...field("summary")} className={`${FIELD} resize-y`} rows={4} maxLength={2000} />
        </label>
        <label htmlFor={`${id}-location`} className="grid gap-1.5">
          <span className={FIELD_LABEL}>{t("fieldLocation")}</span>
          <input {...field("location")} className={FIELD} maxLength={200} />
        </label>
        <label htmlFor={`${id}-headline`} className="grid gap-1.5">
          <span className={FIELD_LABEL}>{t("fieldHeadline")}</span>
          <input {...field("headline")} className={FIELD} maxLength={300} />
        </label>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-valueProps`} className={FIELD_LABEL}>{t("fieldValueProps")}</label>
          <textarea {...field("valueProps")} className={`${FIELD} resize-y`} rows={4} aria-describedby={`${hintId}-vp`} />
          <p id={`${hintId}-vp`} className="text-xs text-(color:--muted)">{t("onePerLine")}</p>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-buyerSearches`} className={FIELD_LABEL}>{t("fieldBuyerSearches")}</label>
          <textarea {...field("buyerSearches")} className={`${FIELD} resize-y`} rows={4} aria-describedby={`${hintId}-bs`} />
          <p id={`${hintId}-bs`} className="text-xs text-(color:--muted)">{t("onePerLine")}</p>
        </div>
        {error ? <p role="alert" className={DIALOG_ERROR}>{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} disabled={saving} onClick={() => dialogRef.current?.close()}>{t("cancel")}</button>
          <button type="submit" className={PRIMARY_BUTTON} disabled={saving} aria-busy={saving || undefined}>
            {saving ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}{t("save")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
