"use client";

import { useEffect, useState, type RefObject } from "react";
import "./onboarding.css";

type Layout = { rect: { top: number; left: number; width: number; height: number } | null; card: { top: number; left: number } | null };

/** Último elemento con ese ancla: en el chat puede haber varias tarjetas y la vigente es la más nueva. */
function anchorOf(name: string) {
  const all = document.querySelectorAll<HTMLElement>(`[data-onboarding="${name}"]`);
  return all.length ? all[all.length - 1] : null;
}

/** Resaltado, posición de la tarjeta y foco del paso actual. Sin ancla en pantalla, la tarjeta queda centrada (CSS). */
export function useSpotlight(open: boolean, anchorName: string, focus: boolean, bodyId: string, cardRef: RefObject<HTMLDivElement | null>) {
  const [layout, setLayout] = useState<Layout>({ rect: null, card: null });
  useEffect(() => {
    if (!open) return;
    const anchor = anchorOf(anchorName);
    const card = cardRef.current;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!anchor || !card) { setLayout({ rect: null, card: null }); return; }
      const r = anchor.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = { top: r.top, left: r.left, width: r.width, height: r.height };
      if (vw <= 640) { setLayout({ rect, card: null }); return; }
      const gap = 14, margin = 16, cw = card.offsetWidth, ch = card.offsetHeight;
      const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
      let top: number, left = clamp(r.left, margin, vw - cw - margin);
      if (r.bottom + gap + ch <= vh - margin) top = r.bottom + gap;
      else if (r.top - gap - ch >= margin) top = r.top - gap - ch;
      else if (r.right + gap + cw <= vw - margin) { left = r.right + gap; top = clamp(r.top, margin, vh - ch - margin); }
      else top = vh - ch - margin;
      setLayout({ rect, card: { top, left } });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    anchor?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });

    let described: HTMLElement | null = null;
    let previousDescription: string | null = null;
    const focusable = "textarea:not(:disabled), select:not(:disabled), button:not(:disabled)";
    const control = focus && anchor ? (anchor.matches(focusable) ? anchor : anchor.querySelector<HTMLElement>(focusable)) : null;
    if (control) {
      control.focus({ preventScroll: true });
      described = control;
      previousDescription = control.getAttribute("aria-describedby");
      control.setAttribute("aria-describedby", [previousDescription, bodyId].filter(Boolean).join(" "));
    } else {
      card?.focus({ preventScroll: true });
    }

    schedule();
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    const observer = new ResizeObserver(schedule);
    if (anchor) observer.observe(anchor);
    if (card) observer.observe(card);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      if (described) {
        if (previousDescription === null) described.removeAttribute("aria-describedby");
        else described.setAttribute("aria-describedby", previousDescription);
      }
    };
  }, [open, anchorName, focus, bodyId, cardRef]);
  return layout;
}
