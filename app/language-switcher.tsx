"use client";

import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import { Check, ChevronDown } from "lucide-react";
import { Popover, usePopover, type Placement } from "@/app/ui/popover";
import { ThemeToggle } from "./theme-toggle";
import "./language-switcher.css";

const LOCALES = [
  { value: "es", name: "Español" },
  { value: "en", name: "English" },
] as const;

function Flag({ locale }: { locale: string }) {
  return (
    <span className={`language-flag language-flag-${locale}`} aria-hidden="true">
      {locale === "en" && <span className="language-flag-canton" />}
    </span>
  );
}

/** `placement`: bottom-end in top bars, top-start in the sidebar footer. The dark-mode toggle sits to its right. */
export function LanguageSwitcher({ placement = "bottom-end" }: { placement?: Placement }) {
  const locale = useLocale();
  const t = useTranslations("LanguageSwitcher");
  const menu = usePopover({ menu: true });
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Navegación nativa de next-intl: cambia el locale (y el pathname localizado) sin recargar el documento.
  function switchLocale(nextLocale: (typeof LOCALES)[number]["value"]) {
    menu.close();
    router.replace({ pathname, query: Object.fromEntries(searchParams) }, { locale: nextLocale });
  }

  return (
    <div className="language-switcher">
      <button
        {...menu.triggerProps}
        type="button"
        className="language-trigger"
        aria-haspopup="listbox"
        aria-label={t("label")}
        title={t("title")}
      >
        <Flag locale={locale} />
        <span className="language-code" aria-hidden="true">{locale.toUpperCase()}</span>
        <ChevronDown className="language-chevron" size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <Popover {...menu.popoverProps} role="listbox" placement={placement} className="language-menu" aria-label={t("label")}>
        {LOCALES.map((item) => (
          <button
            key={item.value}
            type="button"
            role="option"
            aria-selected={item.value === locale}
            className="language-option"
            onClick={() => (item.value === locale ? menu.close() : switchLocale(item.value))}
          >
            <Flag locale={item.value} />
            <span className="language-option-name">{item.name}</span>
            {item.value === locale && <Check className="language-option-check" size={16} strokeWidth={2} aria-hidden="true" />}
          </button>
        ))}
      </Popover>
      <ThemeToggle />
    </div>
  );
}
