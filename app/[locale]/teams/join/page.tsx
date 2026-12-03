import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BrandLogo } from "@/app/brand-logo";
import { LanguageSwitcher } from "@/app/language-switcher";
import { JoinView } from "./join-view";
import "@/app/auth-steps.css";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Teams" });
  return { title: t("joinMetaTitle"), robots: { index: false, follow: false } };
}

// Shell estático: el token (?token=) y la sesión se leen en el cliente.
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <main className="app-shell auth-shell">
      <header className="topbar">
        <BrandLogo />
        <LanguageSwitcher />
      </header>
      <div className="auth-workspace">
        <section className="search-panel auth-panel" aria-labelledby="join-title">
          <Suspense><JoinView /></Suspense>
        </section>
      </div>
    </main>
  );
}
