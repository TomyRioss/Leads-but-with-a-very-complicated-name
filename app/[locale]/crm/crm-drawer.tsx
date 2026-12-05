"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { useModalDialog } from "@/app/ui/use-modal-dialog";

const DRAWER = "fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 border-(color:--line) bg-(--paper) p-0 text-(color:--ink) shadow-[-24px_0_48px_-28px_rgb(23_25_24/0.4)] backdrop:bg-(--ash-950)/40 transition-transform duration-200 ease-out starting:translate-x-full motion-reduce:transition-none sm:w-[460px] sm:max-w-[calc(100vw-1rem)] sm:border-l";

const FOCUSABLE = 'a[href],button:not(:disabled),textarea:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex]:not([tabindex="-1"])';

/** Tab y Shift+Tab dan la vuelta dentro del cajón (el modal nativo deja salir el foco hacia la barra del navegador). */
function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab") return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.tabIndex >= 0 && item.getClientRects().length > 0);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const current = document.activeElement;
  if (event.shiftKey && (current === first || current === event.currentTarget)) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && current === last) { event.preventDefault(); first.focus(); }
}

/** Cajón lateral derecho: <dialog> modal nativo (Esc, foco atrapado, fondo inerte). Clic en el fondo o Esc lo cierran; a pantalla completa en móvil. */
export function CrmDrawer({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useModalDialog(onClose);
  return (
    <dialog ref={ref} aria-label={label} data-crm-drawer="" className={DRAWER} onKeyDown={trapTab} onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      {children}
    </dialog>
  );
}
