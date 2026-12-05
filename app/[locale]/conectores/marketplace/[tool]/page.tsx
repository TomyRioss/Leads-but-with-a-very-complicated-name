import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { WorkspaceShell } from "@/app/workspace/workspace-ui";
import { MCP_MARKETPLACE, findMcpMarketplaceItem } from "@/lib/mcp-marketplace";
import { ToolDetail } from "../tool-detail";

type Params = Promise<{ locale: string; tool: string }>;

// Una página por herramienta del catálogo. Cualquier otro slug es 404.
export function generateStaticParams() {
  return MCP_MARKETPLACE.map((item) => ({ tool: item.id }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { tool } = await params;
  const item = findMcpMarketplaceItem(tool);
  return { title: item ? `${item.name} | Leadta` : "Leadta", robots: { index: false, follow: false } };
}

export default async function Page({ params }: { params: Params }) {
  const { locale, tool } = await params;
  setRequestLocale(locale);
  const item = findMcpMarketplaceItem(tool);
  if (!item) notFound();
  return (
    <WorkspaceShell active="connectors">
      <ToolDetail item={item} />
    </WorkspaceShell>
  );
}
