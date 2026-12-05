"use client";

import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { CrmContact } from "@/lib/crm";
import { Avatar, StageBadge, TAB_FOCUS, formatRelative } from "./crm-parts";

type Props = {
  items: CrmContact[];
  selected: ReadonlySet<string>;
  activeId: string;
  showSeller: boolean;
  onToggle: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  onOpen: (contact: CrmContact) => void;
};

// Los selectores globales de table/td (globals.css) fijan min-width 1160px y nowrap: acá se anulan para que la tabla entre en su contenedor.
const CELL = "px-3 py-2.5 align-middle min-w-0! max-w-none! whitespace-normal!";

export function CrmTable({ items, selected, activeId, showSeller, onToggle, onToggleAll, onOpen }: Props) {
  const t = useTranslations("Crm");
  const channels = useTranslations("Crm.channels");
  const stages = useTranslations("Crm.stages");
  const locale = useLocale();
  const allRef = useRef<HTMLInputElement>(null);
  const allChecked = items.length > 0 && items.every((item) => selected.has(item.id));
  const someChecked = !allChecked && items.some((item) => selected.has(item.id));
  useEffect(() => { if (allRef.current) allRef.current.indeterminate = someChecked; }, [someChecked]);

  return (
    <div className="overflow-x-auto rounded-xl border border-(color:--line) bg-(--paper)">
      <table className="w-full min-w-[640px]! border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-(color:--line) bg-(--ash-50) text-xs font-semibold text-(color:--muted)">
            <th scope="col" className="w-12 min-w-0! px-3 py-2.5">
              <input ref={allRef} type="checkbox" className="size-4 accent-(--lime-dark)" checked={allChecked} aria-label={t("colSelectAll")} onChange={(event) => onToggleAll(event.target.checked)} />
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">{t("colContact")}</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">{t("colActivity")}</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">{t("colLastActivity")}</th>
            {showSeller ? <th scope="col" className="px-3 py-2.5 font-semibold">{t("colSeller")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const label = item.name || item.phone || t("noName");
            const isActive = item.id === activeId;
            return (
              <tr key={item.id} data-contact-id={item.id} tabIndex={0} aria-selected={isActive} onClick={() => onOpen(item)}
                onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onOpen(item); } }}
                className={`cursor-pointer border-b border-(color:--line) last:border-b-0 hover:bg-(--ash-50) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ink) ${isActive ? "bg-(--lime)/20" : ""}`}>
                <td className={`${CELL} w-12`} onClick={(event) => event.stopPropagation()}>
                  <input type="checkbox" className="size-4 accent-(--lime-dark)" checked={selected.has(item.id)} aria-label={t("colSelect", { name: label })} onChange={() => onToggle(item.id)} />
                </td>
                <td className={CELL}>
                  <button type="button" tabIndex={-1} onClick={(event) => { event.stopPropagation(); onOpen(item); }} className={`flex w-full min-w-0 items-center gap-3 rounded-md text-left ${TAB_FOCUS}`}>
                    <Avatar name={label} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-(color:--ink)">{item.phone || t("noPhone")}</span>
                      <span className="block truncate text-xs text-(color:--muted)">{item.name || t("noName")}</span>
                    </span>
                  </button>
                </td>
                <td className={CELL}>
                  <span className="flex flex-wrap items-center gap-2">
                    <StageBadge stage={item.stage} />
                    <span className="text-xs text-(color:--muted)">
                      {item.lastChannel && item.lastStatus ? t("activitySummary", { channel: channels(item.lastChannel), status: stages(item.lastStatus) }) : t("noActivity")}
                    </span>
                  </span>
                </td>
                <td className={`${CELL} whitespace-nowrap text-(color:--ash-700)`}>{formatRelative(item.lastActivityAt, locale, t("noDate"))}</td>
                {showSeller ? <td className={`${CELL} max-w-40 truncate text-(color:--ash-700)`}>{item.sellerName || t("noDate")}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
