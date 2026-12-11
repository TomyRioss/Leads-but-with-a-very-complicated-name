"use client";

import { useTranslations } from "next-intl";
import type { FeedAuthor } from "@/lib/workspace/types";
import { initials } from "./box-parts";

/** Fila "Enviado por" del detalle (Propuestas listas y Enviados): avatar con iniciales y nombre, o "Vos". Sin nombre no se muestra. */
export function AuthorLine({ author }: { author?: FeedAuthor }) {
  const t = useTranslations("MessageBoxes");
  if (!author || (!author.mine && !author.name)) return null;
  const name = author.mine ? t("authorYou") : author.name;
  return (
    <div className="flex items-center gap-3" data-author-line>
      <dt className="w-16 shrink-0 text-(color:--muted)">{t("authorFrom")}</dt>
      <dd className="flex min-w-0 items-center gap-2 truncate">
        <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-(--ash-150) text-[10px] font-semibold text-(color:--ash-800)">{initials(author.name || name)}</span>
        <span className="truncate">{name}</span>
      </dd>
    </div>
  );
}
