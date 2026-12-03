import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { WorkspaceShell } from "@/app/workspace/workspace-ui";
import { TeamsView } from "./teams-view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Teams" });
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

// Shell estático: la sesión (/api/auth/me) y el equipo (/api/teams) se piden en el cliente.
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <WorkspaceShell active="teams">
      <TeamsView />
    </WorkspaceShell>
  );
}
