"use client";

import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Gift, Lock, X } from "lucide-react";
import { AuthForm } from "@/app/auth-form";
import { getPathname } from "@/i18n/navigation";
import "@/app/modal-dialog.css";

/**
 * Se abre al intentar enviar una propuesta (el envío exige cuenta) o ver los datos ocultos de un negocio (`reason: "unlock"`). `beforeLeave` corre al entrar, antes de salir de la
 * página (p. ej. reclamar la corrida con las ediciones); si falla, igual se sale.
 */
export function SignupDialog({ open, onClose, beforeLeave, reason = "send" }: { open: boolean; onClose: () => void; beforeLeave?: () => Promise<unknown>; reason?: "send" | "unlock" }) {
  const t = useTranslations("Explore.signup");
  const tExplore = useTranslations("Explore");
  const locale = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // Next deja la página anterior montada y oculta: un modal abierto seguiría bloqueando los clics de la página nueva.
  useEffect(() => {
    const dialog = dialogRef.current;
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog w-[min(460px,calc(100vw-32px))]!"
      aria-labelledby="explore-signup-title"
      aria-describedby="explore-signup-text"
      onClose={onClose}
      // Backdrop o link: un link navega y el modal no debe quedar abierto en la página oculta.
      onClick={(event) => { if (event.target === event.currentTarget || (event.target as Element).closest("a")) dialogRef.current?.close(); }}
    >
      <div className="modal-body">
        <div className="modal-head">
          <span className="modal-icon" aria-hidden="true"><Lock size={18} /></span>
          <h2 id="explore-signup-title">{t(reason === "unlock" ? "titleUnlock" : "title")}</h2>
          <button type="button" className="modal-close" onClick={() => dialogRef.current?.close()} aria-label={t("close")}><X size={18} aria-hidden="true" /></button>
        </div>
        <p id="explore-signup-text" className="mb-4 flex items-center gap-2 text-sm font-semibold text-(color:--ink)">
          <Gift size={16} className="shrink-0" aria-hidden="true" />{tExplore("trial")}
        </p>
        {/* Registro completo acá mismo: Google arriba, después email, teléfono y contraseña. Solo se monta abierto (Turnstile). */}
        {open ? <AuthForm embedded initialMode="register" onAuthenticated={() => void Promise.resolve(beforeLeave?.()).catch(() => {}).then(() => window.location.assign(getPathname({ href: "/propuestas", locale })))} /> : null}
      </div>
    </dialog>
  );
}
