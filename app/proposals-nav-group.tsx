"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronRight, Inbox, Send, SendHorizontal } from "lucide-react";
import { Link } from "@/i18n/navigation";

// "Mis propuestas" del sidebar como desplegable: el ícono del avión pasa a chevron al pasar el mouse o enfocar, y abre "Inbox" y "Outbox".
// Los subítems son links (Inbox = /propuestas/inbox, Outbox = /propuestas); el activo va en --lime. El estado abierto sigue a la ruta hasta que el usuario lo cambia.

// Los subítems llevan la clase del sidebar (modo colapsado: solo ícono) y, con "!", el verde lima del activo por sobre el gris de .side-nav-item.
const SUB_ITEM = "side-nav-item min-h-10 text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-950) aria-[current=page]:bg-[color-mix(in_srgb,var(--lime)_55%,var(--paper))]! aria-[current=page]:font-bold";
const COLLAPSED_FLUSH = "min-[901px]:[.side-nav[data-collapsed=true]_&]:pl-0 min-[901px]:[html:has(#side-nav-boot-collapsed)_.side-nav:not([data-collapsed])_&]:pl-0";

type Props = {
  /** Página actual del sidebar: "proposals" = Outbox, "inbox" = Inbox. */
  active: string;
  tip: (label: string) => string | undefined;
  onNavigate: () => void;
};

export function ProposalsNavGroup({ active, tip, onNavigate }: Props) {
  const s = useTranslations("Search");
  const t = useTranslations("MessageBoxes");
  const listId = useId();
  const inGroup = active === "proposals" || active === "inbox";
  const [manual, setManual] = useState<boolean | null>(null);
  const open = manual ?? inGroup;
  const label = s("navProposals");
  const Chevron = open ? ChevronDown : ChevronRight;
  // Cerrado con una página del grupo abierta: el padre queda resaltado como "dónde estoy".
  const highlighted = inGroup && !open;

  return (
    <>
      <button
        type="button"
        title={tip(label)}
        aria-expanded={open}
        aria-controls={listId}
        data-nav-group="proposals"
        onClick={() => setManual(!open)}
        className={`group side-nav-item${highlighted ? " bg-[color-mix(in_srgb,var(--lime)_55%,var(--paper))]! font-bold" : ""}`}
      >
        {/* div, no span: el modo colapsado oculta los span hijos del ítem (solo deja el ícono). */}
        <div className="menu-icon grid size-[18px] shrink-0 place-items-center" aria-hidden="true">
          <Send className="col-start-1 row-start-1 transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0 motion-reduce:transition-none" size={18} strokeWidth={1.8} />
          <Chevron className="col-start-1 row-start-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none" size={18} strokeWidth={1.8} />
        </div>
        <span className="min-w-0 flex-1">{label}</span>
        {/* Sin hover (táctil) el cambio de ícono no se ve: el chevron queda fijo al final. */}
        <Chevron className="hidden shrink-0 text-(color:--ash-600) [@media(hover:none)]:block" size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <ul id={listId} hidden={!open} aria-label={t("navGroupAria")} className={`m-0 mt-1 grid list-none gap-1 p-0 pl-4 ${COLLAPSED_FLUSH}`}>
        <li>
          <Link title={tip(t("navInbox"))} className={SUB_ITEM} href="/propuestas/inbox" aria-current={active === "inbox" ? "page" : undefined} onClick={onNavigate}>
            <Inbox className="menu-icon" size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>{t("navInbox")}</span>
          </Link>
        </li>
        <li>
          <Link title={tip(t("navOutbox"))} className={SUB_ITEM} href="/propuestas" aria-current={active === "proposals" ? "page" : undefined} onClick={onNavigate}>
            <SendHorizontal className="menu-icon" size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>{t("navOutbox")}</span>
          </Link>
        </li>
      </ul>
    </>
  );
}
