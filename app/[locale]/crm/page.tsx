import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LeadSuiteSidebar } from "@/app/[locale]/lead-suite/lead-suite-sidebar";
import { LoadingState } from "@/app/workspace/workspace-ui";
import { CrmView } from "./crm-view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Crm" });
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

// Shell estático: la sesión (/api/auth/me) y los contactos (/api/crm) se piden en el cliente.
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "Crm" });
  return (
    <div className="app-shell">
      <LeadSuiteSidebar active="crm" />
      <main className="min-w-0 px-4 pt-6 pb-16 text-(color:--ink) sm:px-6 lg:px-8 lg:pt-10">
        <Suspense fallback={<LoadingState label={t("loading")} />}>
          <CrmView />
        </Suspense>
      </main>
    </div>
  );
}
