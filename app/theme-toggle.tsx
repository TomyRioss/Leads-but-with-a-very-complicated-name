"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Moon, Sun } from "lucide-react";

export const THEME_KEY = "leadta-theme";
const EVENT = "leadta-theme-change";

/** Inline in <head>: applies the saved theme before first paint (no flash). */
export const THEME_SCRIPT = `try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}
const isDark = () => document.documentElement.dataset.theme === "dark";

function setTheme(dark: boolean) {
  if (dark) document.documentElement.dataset.theme = "dark";
  else delete document.documentElement.dataset.theme;
  try {
    localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  } catch {
    // Sin storage (modo privado): el tema dura la visita.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function ThemeToggle() {
  const t = useTranslations("LanguageSwitcher");
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const label = dark ? t("themeLight") : t("themeDark");
  return (
    <button type="button" className="language-trigger theme-toggle" aria-label={label} title={label} onClick={() => setTheme(!dark)}>
      {dark ? <Sun size={17} strokeWidth={1.8} aria-hidden="true" /> : <Moon size={17} strokeWidth={1.8} aria-hidden="true" />}
    </button>
  );
}
