"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Check, Plug, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { FOCUS, PRIMARY_BUTTON } from "@/app/workspace/workspace-ui";
import "@/app/modal-dialog.css";

/** Presentación breve del marketplace antes de entrar a /conectores/marketplace. */
export function MarketplaceIntroDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("McpMarketplace");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const points = t.raw("introPoints") as string[];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={dialogRef} className="modal-dialog" aria-labelledby="marketplace-intro-title" data-testid="marketplace-intro" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      {open ? (
        <div className="modal-body">
          <header className="modal-head">
            <span className="modal-icon" aria-hidden="true"><Plug size={20} /></span>
            <h2 id="marketplace-intro-title">{t("introTitle")}</h2>
            <button type="button" className="modal-close" onClick={onClose} aria-label={t("introClose")}><X size={18} aria-hidden="true" /></button>
          </header>
          <p className="modal-intro">{t("introLead")}</p>
          <ul className="m-0 grid list-none gap-2.5 p-0">
            {points.map((point) => (
              <li key={point} className="flex items-start gap-2.5 text-sm text-(color:--ink)">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-(--lime)" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>{point}
              </li>
            ))}
          </ul>
          <Link href="/conectores/marketplace" className={`${PRIMARY_BUTTON} w-full ${FOCUS}`}>{t("introCta")}</Link>
        </div>
      ) : null}
    </dialog>
  );
}
