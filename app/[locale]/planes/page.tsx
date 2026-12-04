import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PriceSections } from "@/app/pricing/pricing-sections";
import { WorkspaceShell } from "@/app/workspace/workspace-ui";
import "@/app/pricing/pricing.css";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Pricing" });
  return { title: t("pageTitle"), robots: { index: false, follow: false } };
}

/** Planes dentro del panel: mismas tarjetas que "/pricing", con el contenedor y el encabezado de las páginas de la app. */
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <WorkspaceShell active="plans">
      <PriceSections locale={locale} variant="app" />
    </WorkspaceShell>
  );
}
