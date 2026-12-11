"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
import { LEADTITA_TOUR_EVENT } from "@/app/[locale]/lead-suite/chat-panel";
import "../modal-dialog.css";

const SEEN_KEY = "leadta:leadtita-video-seen";
const VIDEO_URL = "https://drive.google.com/file/d/1jJSnFz5VLE1npGa9eCA1l3Vw43r4AEKP/preview";

/** Video tutorial de Leadtita: se abre solo la primera vez y luego con el botón "?" del chat (LEADTITA_TOUR_EVENT). */
export function LeadtitaVideo() {
  const t = useTranslations("Onboarding.leadtita");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  const show = useCallback(() => {
    try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* sin storage: se muestra cada vez */ }
    setOpen(true);
  }, []);

  useEffect(() => {
    let seen = true;
    try { seen = localStorage.getItem(SEEN_KEY) === "1"; } catch { /* sin storage */ }
    const first = seen ? 0 : window.setTimeout(show, 0);
    window.addEventListener(LEADTITA_TOUR_EVENT, show);
    return () => { window.clearTimeout(first); window.removeEventListener(LEADTITA_TOUR_EVENT, show); };
  }, [show]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const close = () => setOpen(false);

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      style={{ width: "min(880px, calc(100vw - 32px))" }}
      aria-labelledby="leadtita-video-title"
      data-testid="leadtita-video"
      onClose={close}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <div className="modal-body">
        <div className="modal-head">
          <h2 id="leadtita-video-title">{t("videoTitle")}<span className="brand-dot" aria-hidden="true">.</span></h2>
          <button type="button" className="modal-close" onClick={close} aria-label={t("videoClose")}><X size={18} aria-hidden="true" /></button>
        </div>
        {open && (
          <iframe
            className="mt-4 aspect-video w-full rounded-lg border border-(--line) bg-(--ash-100)"
            src={VIDEO_URL}
            title={t("videoTitle")}
            allow="autoplay; fullscreen"
            allowFullScreen
          />
        )}
      </div>
    </dialog>
  );
}
