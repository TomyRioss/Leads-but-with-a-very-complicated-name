import { Fragment } from "react";
import { splitTemplateVariables } from "@/lib/proposal-templates";
import { VARIABLE_MARK } from "@/app/[locale]/campanas/variable-highlight";

// Variable {x}: la completa Leadtita sola (chip lima). Hueco [x]: se completa a mano (chip con borde punteado, distinto sin depender del color).
export const AUTO_CHIP = `${VARIABLE_MARK} px-1 font-mono text-[0.85em]`;
export const MANUAL_CHIP = "rounded-[4px] border border-dashed border-(--ash-500) bg-(--ash-100) px-1 font-mono text-[0.85em] text-(color:--ash-800)";

/** Texto de un modelo con {variables} y [huecos] resaltados como chips. La concatenación del texto visible es el original. */
export function ModelText({ text }: { text: string }) {
  return splitTemplateVariables(text).map((part, index) => {
    if (part.variable) return <mark key={index} className={AUTO_CHIP}>{part.text}</mark>;
    return <Fragment key={index}>{part.text.split(/(\[[^\]\n]{1,40}\])/).map((piece, pieceIndex) => (
      /^\[[^\]\n]{1,40}\]$/.test(piece) ? <span key={pieceIndex} className={MANUAL_CHIP}>{piece}</span> : <Fragment key={pieceIndex}>{piece}</Fragment>
    ))}</Fragment>;
  });
}

/** Leyenda breve: qué significa cada tipo de chip y qué hace "Usar este modelo". */
export function ModelLegend({ auto, manual, use }: { auto: string; manual: string; use: string }) {
  return (
    <div className="mb-3 grid gap-1.5 rounded-lg bg-(--ash-50) px-3 py-2.5 text-[11.5px] leading-snug text-(color:--ash-700)">
      <p className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-1"><mark className={AUTO_CHIP}>{"{variable}"}</mark>{auto}</p>
      <p className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-1"><span className={MANUAL_CHIP}>[campo]</span>{manual}</p>
      <p className="m-0 text-(color:--ash-600)">{use}</p>
    </div>
  );
}
