"use client";

import { Fragment, useEffect, useRef, type ComponentProps, type RefObject } from "react";
import { splitTemplateVariables } from "@/lib/proposal-templates";

/** Verde lima de la paleta, opaco (mezclado con el papel) para que el texto --ink se lea igual en tema claro y oscuro. */
export const VARIABLE_MARK = "rounded-[4px] bg-[color-mix(in_srgb,var(--lime)_50%,var(--paper))] text-(color:--ink)";
const UNKNOWN_MARK = "rounded-[4px] bg-transparent underline decoration-[#8a1c12] decoration-wavy";

/** Texto con las variables conocidas resaltadas (tarjetas). */
export function VariableText({ text }: { text: string }) {
  return splitTemplateVariables(text).map((part, index) => (part.variable === "known"
    ? <mark key={index} className={`${VARIABLE_MARK} px-1 font-mono text-[0.85em]`}>{part.text}</mark>
    : <Fragment key={index}>{part.text}</Fragment>));
}

// Espejo: misma caja, fuente y salto de línea que el campo real, con el texto transparente y solo el fondo de las variables visible.
// Va detrás del campo (que queda transparente), así el texto, el cursor y la selección son los nativos.
const MIRROR_BASE = "pointer-events-none absolute inset-0 rounded-lg border border-transparent px-3 py-2.5 text-sm text-transparent select-none";

function Marks({ value }: { value: string }) {
  return splitTemplateVariables(value).map((part, index) => (part.variable
    ? <mark key={index} className={`${part.variable === "known" ? VARIABLE_MARK : UNKNOWN_MARK} text-transparent`}>{part.text}</mark>
    : <Fragment key={index}>{part.text}</Fragment>));
}

type TextareaProps = Omit<ComponentProps<"textarea">, "ref" | "value"> & { value: string; textareaRef: RefObject<HTMLTextAreaElement | null> };

/** Textarea que resalta las variables {x} mientras se escribe. Resto de props: las de un textarea. */
export function VariableTextarea({ value, textareaRef, className = "", onScroll, ...rest }: TextareaProps) {
  const mirror = useRef<HTMLDivElement>(null);
  const sync = () => { if (mirror.current && textareaRef.current) mirror.current.scrollTop = textareaRef.current.scrollTop; };
  useEffect(() => {
    if (mirror.current && textareaRef.current) mirror.current.scrollTop = textareaRef.current.scrollTop;
  }, [value, textareaRef]);
  return (
    <div className="relative rounded-lg bg-(--paper)">
      <div ref={mirror} aria-hidden="true" data-variable-mirror className={`${MIRROR_BASE} overflow-y-auto break-words whitespace-pre-wrap [scrollbar-color:transparent_transparent]`}>
        <Marks value={value} />{"\n"}
      </div>
      <textarea
        {...rest}
        value={value}
        ref={textareaRef}
        onScroll={(event) => { sync(); onScroll?.(event); }}
        className={`${className} relative block bg-transparent!`}
      />
    </div>
  );
}

type InputProps = Omit<ComponentProps<"input">, "ref" | "value"> & { value: string; inputRef: RefObject<HTMLInputElement | null> };

/** Input de una línea que resalta las variables {x}; el espejo sigue el desplazamiento horizontal del texto. */
export function VariableInput({ value, inputRef, className = "", ...rest }: InputProps) {
  const mirror = useRef<HTMLDivElement>(null);
  const sync = () => { if (mirror.current && inputRef.current) mirror.current.scrollLeft = inputRef.current.scrollLeft; };
  const syncSoon = () => requestAnimationFrame(sync);
  useEffect(() => {
    const follow = () => { if (mirror.current && inputRef.current) mirror.current.scrollLeft = inputRef.current.scrollLeft; };
    follow();
    document.addEventListener("selectionchange", follow);
    return () => document.removeEventListener("selectionchange", follow);
  }, [value, inputRef]);
  return (
    <div className="relative rounded-lg bg-(--paper)">
      <div ref={mirror} aria-hidden="true" data-variable-mirror className={`${MIRROR_BASE} overflow-hidden whitespace-pre`}>
        <Marks value={value} />
      </div>
      <input
        {...rest}
        value={value}
        ref={inputRef}
        onKeyUp={(event) => { syncSoon(); rest.onKeyUp?.(event); }}
        onInput={(event) => { syncSoon(); rest.onInput?.(event); }}
        className={`${className} relative block bg-transparent!`}
      />
    </div>
  );
}
