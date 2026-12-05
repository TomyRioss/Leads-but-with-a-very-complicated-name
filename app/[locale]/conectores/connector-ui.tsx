"use client";

import { useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { Ellipsis, Plug } from "lucide-react";
import { FOCUS } from "@/app/workspace/workspace-ui";

/** Campo de texto y select de los diálogos de conectores. */
export const INPUT = `min-h-11 w-full rounded-lg border border-(color:--line) bg-(--paper) px-3 text-sm text-(color:--ink) placeholder:text-(color:--muted) disabled:opacity-60 ${FOCUS}`;
export const FIELD_LABEL = "grid gap-1.5 text-xs font-semibold text-(color:--ash-800)";
/** Botón compacto de una fila de conector. */
export const ROW_BUTTON = `inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-(color:--line) bg-(--paper) px-3 text-[13px] font-semibold text-(color:--ink) hover:bg-(--ash-50) disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
export const ROW_PRIMARY = `inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-(--lime) px-3.5 text-[13px] font-semibold text-(color:--ink) hover:bg-(--lime-dark) disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
export const ROW_DANGER = `inline-flex min-h-9 items-center justify-center rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3.5 text-[13px] font-semibold text-[#8a1c12] hover:bg-[#fdeceb] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;

/** Recuadro de logo para conectores que no son del catálogo (mismo tamaño y borde que McpLogo). */
export function LogoBox({ Icon, size = 40 }: { Icon: ComponentType<{ size?: number | string; strokeWidth?: number }>; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-xl border border-(color:--line) bg-(--ash-50) text-(color:--ash-700)" style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.46)} strokeWidth={1.7} />
    </span>
  );
}

/**
 * Logo de una conexión que viene del servidor (logo propio o favicon del sitio). Mientras carga, o si el servidor no tiene logo (404),
 * muestra el enchufe. Cambiar `src` reinicia el estado (usar `key={src}` en quien lo llama).
 */
export function ConnectorIcon({ src, size = 40 }: { src: string; size?: number }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // Una imagen ya en caché puede estar completa antes de que React enganche onLoad.
  const ref = (node: HTMLImageElement | null) => { if (node?.complete && node.naturalWidth > 0) setLoaded(true); };
  const inner = Math.round(size * 0.55);
  return (
    <span className="relative grid shrink-0 place-items-center overflow-hidden rounded-xl border border-(color:--line) bg-(--ash-50) text-(color:--ash-700)" style={{ width: size, height: size }} aria-hidden="true" data-testid="connector-icon" data-icon={failed ? "fallback" : loaded ? "image" : "loading"}>
      {!loaded && <Plug size={Math.round(size * 0.46)} strokeWidth={1.7} />}
      {!failed && (
        // eslint-disable-next-line @next/next/no-img-element -- Imagen autenticada y cacheada del propio endpoint; next/image no aplica.
        <img ref={ref} src={src} alt="" width={inner} height={inner} decoding="async" onLoad={() => setLoaded(true)} onError={() => setFailed(true)}
          className={`absolute object-contain ${loaded ? "" : "opacity-0"}`} style={{ width: inner, height: inner }} />
      )}
    </span>
  );
}

/** Fila de una lista de conectores: logo, nombre, descripción de una línea y acciones a la derecha. `below` va debajo (avisos, confirmación). */
export function ConnectorRow({ logo, name, subtitle, status, actions, below, testId, health, enabled }: { logo: ReactNode; name: string; subtitle?: ReactNode; status?: ReactNode; actions?: ReactNode; below?: ReactNode; testId?: string; health?: string; enabled?: boolean }) {
  return (
    <li data-testid={testId} data-health={health} data-enabled={enabled === undefined ? undefined : String(enabled)} className="px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        {logo}
        <div className="min-w-0 flex-1 basis-44">
          <p className="m-0 truncate text-[15px] font-semibold text-(color:--ink)">{name}</p>
          {subtitle ? <p className="m-0 mt-0.5 line-clamp-2 text-[13px] text-(color:--muted)">{subtitle}</p> : null}
          {status ? <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{status}</div> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {below ? <div className="mt-3 sm:pl-[52px]">{below}</div> : null}
    </li>
  );
}

/** Contenedor de filas con bordes finos y separadores. */
export function ConnectorList({ children, label }: { children: ReactNode; label?: string }) {
  return <ul aria-label={label} className="m-0 grid list-none divide-y divide-(color:--line) rounded-xl border border-(color:--line) bg-(--paper) p-0">{children}</ul>;
}

/** Menú "…" de una fila (role=menu): abre con click, cierra con Escape o clic afuera y se recorre con flechas. */
export function RowMenu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { event.stopPropagation(); setOpen(false); trigger.current?.focus(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(root.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []);
    if (items.length === 0) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  }

  return (
    <div ref={root} className="relative" onKeyDown={onKey}>
      <button ref={trigger} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((value) => !value)}
        className={`grid size-9 place-items-center rounded-lg text-(color:--ash-700) hover:bg-(--ash-100) hover:text-(color:--ink) ${open ? "bg-(--ash-100)" : ""} ${FOCUS}`}>
        <Ellipsis size={18} aria-hidden="true" />
      </button>
      {open ? <div id={id} role="menu" aria-label={label} className="absolute top-full right-0 z-20 mt-1 grid min-w-52 gap-0.5 rounded-xl border border-(color:--line) bg-(--paper) p-1 shadow-[0_12px_28px_-12px_rgb(23_25_24/0.3)]">{children(close)}</div> : null}
    </div>
  );
}

export function MenuItem({ children, onSelect, label, disabled, danger }: { children: ReactNode; onSelect: () => void; label?: string; disabled?: boolean; danger?: boolean }) {
  return <button type="button" role="menuitem" aria-label={label} disabled={disabled} onClick={onSelect} className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium disabled:opacity-60 ${danger ? "text-[#8a1c12] hover:bg-[#fff6f5]" : "text-(color:--ink) hover:bg-(--ash-50)"} ${FOCUS}`}>{children}</button>;
}
