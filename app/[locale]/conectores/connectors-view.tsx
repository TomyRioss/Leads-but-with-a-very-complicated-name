"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Building2, Store, UserRound } from "lucide-react";
import { ConnectedAppsCard, CustomMcpPanel, useActiveBusiness } from "@/app/[locale]/integraciones/integrations-view";
import { FOCUS, PageHeader, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { MarketplaceIntroDialog } from "./marketplace-intro-dialog";
import { useMcpConnections } from "./marketplace/use-mcp-connections";

type Tab = "personal" | "business";
const TABS = ["personal", "business"] as const;
const ICONS = { personal: UserRound, business: Building2 } as const;

/** Conectores personalizados y MCP por tabs: Personal (cuenta) y Negocio (negocio activo). Reutiliza las tarjetas de /integraciones. */
export function ConnectorsView() {
  const t = useTranslations("Connectors");
  const tm = useTranslations("McpMarketplace");
  const { business, generation } = useActiveBusiness();
  // Un solo pedido de conexiones para las dos pestañas (ambas quedan montadas, una oculta).
  const mcp = useMcpConnections();
  const [tab, setTab] = useState<Tab>("personal");
  const [introOpen, setIntroOpen] = useState(false);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ personal: null, business: null });

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <>
      <PageHeader id="connectors-title" title={t("title")} intro={t("intro")}>
        <button type="button" onClick={() => setIntroOpen(true)} aria-haspopup="dialog" className={SECONDARY_BUTTON}><Store size={16} aria-hidden="true" />{tm("openButton")}</button>
      </PageHeader>
      <MarketplaceIntroDialog open={introOpen} onClose={() => setIntroOpen(false)} />
      <div role="tablist" aria-label={t("tabsLabel")} className="mb-5 inline-flex rounded-xl border border-(color:--line) bg-(--ash-50) p-1">
        {TABS.map((id) => {
          const Icon = ICONS[id];
          return (
            <button key={id} ref={(node) => { tabRefs.current[id] = node; }} type="button" role="tab" id={`connectors-tab-${id}`} aria-selected={tab === id} aria-controls={`connectors-panel-${id}`} tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)} onKeyDown={onTabKey}
              className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold ${FOCUS} ${tab === id ? "bg-(--paper) text-(color:--ink) shadow-[0_1px_2px_rgb(23_25_24/0.12)]" : "text-(color:--muted) hover:text-(color:--ink)"}`}>
              <Icon size={16} strokeWidth={1.8} aria-hidden="true" />{t(`${id}Title`)}
            </button>
          );
        })}
      </div>
      <div key={generation} className="max-w-3xl">
        <section role="tabpanel" id="connectors-panel-personal" aria-labelledby="connectors-tab-personal" data-testid="connectors-personal" hidden={tab !== "personal"} className="grid gap-4">
          <p className="text-sm text-(color:--muted)">{t("personalNote")}</p>
          <CustomMcpPanel mcp={mcp} businessId={business?.id ?? ""} businessName={business?.name ?? ""} fixedScope="account" collapsibleForm />
          <ConnectedAppsCard />
        </section>
        <section role="tabpanel" id="connectors-panel-business" aria-labelledby="connectors-tab-business" data-testid="connectors-business" hidden={tab !== "business"} className="grid gap-4">
          <p className="text-sm text-(color:--muted)">{business ? t("businessNote", { name: business.name }) : t("businessNone")}</p>
          {business ? <CustomMcpPanel mcp={mcp} businessId={business.id} businessName={business.name} fixedScope="business" collapsibleForm /> : null}
        </section>
      </div>
    </>
  );
}
