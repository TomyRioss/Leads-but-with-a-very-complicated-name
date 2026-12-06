"use client";

import { useEffect, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { X } from "lucide-react";
import { BrandMark } from "@/app/brand-logo";
import { LEADTA_WHATSAPP } from "@/lib/plans";
import "./whatsapp-float.css";

const WHATSAPP_NUMBER = LEADTA_WHATSAPP;
// Mismo corte que el breakpoint `sm` de .wa-float en whatsapp-float.css.
const DESKTOP_QUERY = "(min-width: 640px)";
const isTextField = (target: EventTarget | null) => target instanceof HTMLElement && target.matches("input:not([type=checkbox],[type=radio],[type=button],[type=submit]), textarea, select, [contenteditable=true]");

type WhatsappFloatProps = {
  hello: string;
  text: string;
  prefill: string;
  openLabel: string;
  closeLabel: string;
};

export function WhatsappFloat({ hello, text, prefill, openLabel, closeLabel }: WhatsappFloatProps) {
  const [visible, setVisible] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    // El popup se abre solo en desktop; en mobile tapa contenido, así que queda solo el botón.
    const timer = window.setTimeout(() => {
      setCardOpen(window.matchMedia(DESKTOP_QUERY).matches);
      setVisible(true);
    }, 2000);
    // En mobile, mientras se escribe en un campo (teclado abierto) el widget se oculta para no tapar el envío.
    const onFocusIn = (event: FocusEvent) => setTyping(!window.matchMedia(DESKTOP_QUERY).matches && isTextField(event.target));
    const onFocusOut = () => setTyping(false);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  if (!visible || typing) return null;

  const href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(prefill)}`;

  return (
    <div className="wa-float">
      {cardOpen && (
        <div className="wa-card">
          <a className="wa-card-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={openLabel}>
            <BrandMark className="wa-brand" />
            <span className="wa-card-copy">
              <strong>{hello}</strong>
              <span>{text}</span>
            </span>
          </a>
          <button type="button" className="wa-close" onClick={() => setCardOpen(false)} aria-label={closeLabel}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <a className="wa-button" href={href} target="_blank" rel="noopener noreferrer" aria-label={openLabel}>
        <FaWhatsapp size={30} aria-hidden="true" />
        <span className="wa-badge" aria-hidden="true">1</span>
      </a>
    </div>
  );
}
