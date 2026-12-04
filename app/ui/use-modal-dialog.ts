"use client";

import { useLayoutEffect, useRef } from "react";

export const DIALOG = "fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(560px,calc(100vw-32px))] max-w-[calc(100vw-32px)] overflow-auto rounded-2xl border border-(color:--line) bg-(--paper) p-0 text-(color:--ink) shadow-[0_28px_56px_-28px_rgb(23_25_24/0.38)] backdrop:bg-(--ash-950)/40";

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
