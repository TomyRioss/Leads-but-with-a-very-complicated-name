"use client";

import type { ReactNode } from "react";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { Popover, usePopover } from "@/app/ui/popover";

export type ResultMenuItem = { key: string; label: string; icon: ReactNode; disabled?: boolean; busy?: boolean; onSelect: () => void };

/** Un solo botón "Acciones" con menú accesible (Popover compartido: flechas, Esc, clic afuera) para las acciones del lote de resultados. */
export function ResultActionsMenu({ label, items }: { label: string; items: ResultMenuItem[] }) {
  const menu = usePopover({ menu: true });
  if (items.length === 0) return null;
  const busy = items.some((item) => item.busy);
  return (
    <>
      <button {...menu.triggerProps} type="button" className="ls-chat__result-menu-trigger" aria-haspopup="menu">
        {busy ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} /> : null}
        <span>{label}</span>
        <ChevronDown aria-hidden="true" size={15} />
      </button>
      <Popover {...menu.popoverProps} role="menu" placement="bottom-start" className="ls-chat__result-menu" aria-label={label}>
        {items.map((item) => (
          <button key={item.key} type="button" role="menuitem" className="ls-chat__result-menu-item" disabled={item.disabled} onClick={() => { menu.close(); item.onSelect(); }}>
            {item.busy ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} /> : item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </Popover>
    </>
  );
}
