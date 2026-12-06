"use client";

import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Popover, usePopover } from "@/app/ui/popover";
import { getSession } from "@/lib/client/session";

const ITEM = "flex min-h-11 items-center rounded-xl px-3.5 text-[15px] font-semibold text-(--ash-700) no-underline transition-colors hover:bg-(--ash-100) hover:text-(--ink) focus-visible:outline-2 focus-visible:outline-(--ash-950) aria-[current=page]:bg-(--lime) aria-[current=page]:text-(--ash-950)";

/** Menú hamburguesa del header público: Precios (Crear cuenta bajo 560px e Ingresar bajo 360px; Ir a Leadta bajo 480px con sesión) cuando la barra de links no entra (<1100px). */
export function HeaderMenu({ current }: { current: "home" | "blog" | "pricing" | "other" }) {
  const t = useTranslations("Landing.nav");
  const tp = useTranslations("Pricing");
  const menu = usePopover({ menu: true });
  const [member, setMember] = useState(false);

  useEffect(() => {
    let active = true;
    getSession()
      .then((payload) => { if (active) setMember(Boolean(payload.user)); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  // Si la ventana crece hasta mostrar la barra de links, el menú abierto sobra.
  useEffect(() => {
    if (!menu.open) return;
    const query = window.matchMedia("(min-width: 1100px)");
    const onChange = () => { if (query.matches) menu.close(); };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [menu]);

  const Icon = menu.open ? X : Menu;
  return (
    <>
      <button
        {...menu.triggerProps}
        type="button"
        aria-haspopup="menu"
        aria-label={t("menu")}
        className="inline-flex size-[42px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-(--ash-300) bg-(--paper) text-(--ash-950) transition-colors hover:border-(--ash-700) focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-(--ash-950) aria-expanded:border-(--lime-dark) aria-expanded:bg-(--lime) min-[1100px]:hidden"
      >
        <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
      </button>
      <Popover
        {...menu.popoverProps}
        role="menu"
        aria-label={t("aria")}
        placement="bottom-end"
        offset={10}
        className="w-60 rounded-2xl border border-(--ash-200) bg-(--paper) p-2 shadow-[0_16px_40px_-16px_rgb(23_25_24/0.4)]"
      >
        <Link role="menuitem" href="/pricing" className={ITEM} aria-current={current === "pricing" ? "page" : undefined} onClick={menu.close}>{t("plans")}</Link>
        {member && (
          <Link role="menuitem" href="/leadtita" className={`${ITEM} mt-1 justify-center bg-(--lime) text-(--ash-950) hover:bg-(--lime-dark) hover:text-(--ash-950) min-[480px]:hidden`} onClick={menu.close}>{tp("goToLeadta")}</Link>
        )}
        {!member && (
          <Link role="menuitem" href="/login" className={`${ITEM} mt-1 min-[360px]:hidden`} onClick={menu.close}>{t("login")}</Link>
        )}
        {!member && (
          <Link role="menuitem" href="/register" className={`${ITEM} mt-1 justify-center bg-(--lime) text-(--ash-950) hover:bg-(--lime-dark) hover:text-(--ash-950) min-[560px]:hidden`} onClick={menu.close}>{t("signup")}</Link>
        )}
      </Popover>
    </>
  );
}
