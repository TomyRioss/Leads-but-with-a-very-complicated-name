import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LeadSuiteSidebar } from "@/app/[locale]/lead-suite/lead-suite-sidebar";
import { LoadingState } from "@/app/workspace/workspace-ui";
import { ProposalsView } from "./proposals-view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Workspace.proposals" });
  return { title: t("pageTitle"), robots: { index: false, follow: false } };
}

// Shell estático: ?campaign= / ?business= se leen en el cliente (useSearchParams dentro de Suspense).
// Sin el main centrado de WorkspaceShell: el subsidebar de propuestas va pegado al sidebar principal.
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "Workspace.proposals" });
  return (
    <div className="app-shell">
      <LeadSuiteSidebar active="proposals" />
      <main className="min-w-0 text-(color:--ink)">
        <Suspense fallback={<div className="px-4 pt-6 sm:px-6 lg:px-10"><LoadingState label={t("loading")} /></div>}>
          <ProposalsView />
        </Suspense>
      </main>
    </div>
  );
}
