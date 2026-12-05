"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Upload } from "lucide-react";
import { imageFileToIconDataUrl } from "@/lib/client/resize-icon";
import { FIELD_LABEL, INPUT, ROW_BUTTON, ROW_PRIMARY } from "./connector-ui";

const FORM = "grid gap-2.5 rounded-lg border border-(color:--line) bg-(--ash-50) p-3";

/** Renombrar una conexión (inline, debajo de su fila). */
export function RenameForm({ name, busy, onSave, onCancel }: { name: string; busy: boolean; onSave: (name: string) => void; onCancel: () => void }) {
  const t = useTranslations("integrations.customMcp");
  const [value, setValue] = useState(name);
  const unchanged = value.trim() === name || !value.trim();
  function submit(event: FormEvent) { event.preventDefault(); if (!unchanged) onSave(value.trim()); }
  return (
    <form onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }} className={FORM} aria-label={t("manage.rename")}>
      <label className={FIELD_LABEL}>{t("manage.renameLabel")}
        <input className={INPUT} value={value} onChange={(event) => setValue(event.target.value)} maxLength={80} required autoFocus disabled={busy} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={ROW_PRIMARY} disabled={busy || unchanged}>{busy ? t("manage.save") : t("manage.renameSave")}</button>
        <button type="button" className={ROW_BUTTON} disabled={busy} onClick={onCancel}>{t("cancel")}</button>
      </div>
    </form>
  );
}

/** Cambiar el logo: subir una imagen (se reduce en el navegador), pegar una URL https o volver al logo del sitio. */
export function LogoForm({ name, busy, onSave, onCancel }: { name: string; busy: boolean; onSave: (icon: string | null) => void; onCancel: () => void }) {
  const t = useTranslations("integrations.customMcp");
  const [url, setUrl] = useState("");
  const [fileError, setFileError] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  async function pick(files: FileList | null) {
    const chosen = files?.[0];
    if (file.current) file.current.value = "";
    if (!chosen) return;
    const data = await imageFileToIconDataUrl(chosen);
    setFileError(!data);
    if (data) onSave(data);
  }
  function submitUrl(event: FormEvent) { event.preventDefault(); if (url.trim()) onSave(url.trim()); }
  return (
    <div role="group" aria-label={t("manage.logoTitle", { name })} onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }} className={FORM}>
      <p className="m-0 text-[13px] text-(color:--muted)">{t("manage.logoHint")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ROW_BUTTON} disabled={busy} onClick={() => file.current?.click()}><Upload size={14} aria-hidden="true" />{t("manage.logoUpload")}</button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" tabIndex={-1} aria-label={t("manage.logoUpload")} data-testid="logo-file" onChange={(event) => void pick(event.target.files)} />
        <button type="button" className={ROW_BUTTON} disabled={busy} onClick={() => onSave(null)}>{t("manage.logoUseSite")}</button>
      </div>
      <form onSubmit={submitUrl} className="grid gap-2">
        <label className={FIELD_LABEL}>{t("manage.logoUrlLabel")}
          <input className={INPUT} type="url" inputMode="url" placeholder="https://" value={url} onChange={(event) => setUrl(event.target.value)} maxLength={500} disabled={busy} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={ROW_PRIMARY} disabled={busy || !url.trim()}>{busy ? t("manage.save") : t("manage.logoUrlSave")}</button>
          <button type="button" className={ROW_BUTTON} disabled={busy} onClick={onCancel}>{t("cancel")}</button>
        </div>
      </form>
      {fileError && <p role="alert" className="m-0 text-[13px] text-[#8a1c12]">{t("manage.logoError")}</p>}
    </div>
  );
}
