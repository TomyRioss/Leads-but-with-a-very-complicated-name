import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LeadSuiteSidebar } from "@/app/[locale]/lead-suite/lead-suite-sidebar";
import { PriceSections } from "@/app/pricing/pricing-sections";
import "@/app/pricing/pricing.css";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Pricing" });
  return { title: t("pageTitle"), robots: { index: false, follow: false } };
}

/** Planes dentro del panel: mismo contenido que "/pricing" con el sidebar de la app. */
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <div className="app-shell">
      <LeadSuiteSidebar active="plans" />
      <main className="pricing-shell min-w-0 flex-1">
        <PriceSections locale={locale} />
      </main>
    </div>
  );
}
