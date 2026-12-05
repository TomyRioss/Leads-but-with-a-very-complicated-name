import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { WorkspaceShell } from "@/app/workspace/workspace-ui";
import { MarketplaceView } from "./marketplace-view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "McpMarketplace" });
  return { title: `${t("title")} | Leadta`, robots: { index: false, follow: false } };
}

// Shell estático: la sesión y las conexiones se piden en el cliente.
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <WorkspaceShell active="connectors">
      <MarketplaceView />
    </WorkspaceShell>
  );
}
