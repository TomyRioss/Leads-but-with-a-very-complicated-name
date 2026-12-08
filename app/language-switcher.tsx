"use client";

import { ThemeToggle } from "./theme-toggle";
import "./language-switcher.css";

/** Idioma desactivado (la app es solo español): queda el botón de modo oscuro dentro del contenedor histórico `.language-switcher`. */
export function LanguageSwitcher() {
  return (
    <div className="language-switcher">
      <ThemeToggle />
    </div>
  );
}
