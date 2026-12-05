"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Building2, Store, UserRound } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useActiveBusiness } from "@/app/[locale]/integraciones/integrations-view";
import { FOCUS, PageHeader, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { ConnectedAppsPanel } from "./connected-apps-panel";
import { CustomConnectorsPanel } from "./custom-connectors-panel";
import { useMcpConnections } from "./marketplace/use-mcp-connections";

type Tab = "personal" | "business";
const TABS = ["personal", "business"] as const;
const ICONS = { personal: UserRound, business: Building2 } as const;

/** Conectores por tabs: Personal (cuenta) y Negocio (negocio activo). Lista de conectores y apps al estilo del directorio de Claude. */
export function ConnectorsView() {
  const t = useTranslations("Connectors");
  const tm = useTranslations("McpMarketplace");
  const { business, generation } = useActiveBusiness();
  // Un solo pedido de conexiones para las dos pestañas (ambas quedan montadas, una oculta).
  const mcp = useMcpConnections();
  const [tab, setTab] = useState<Tab>("personal");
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
        <Link href="/conectores/marketplace" className={SECONDARY_BUTTON}><Store size={16} aria-hidden="true" />{tm("openButton")}</Link>
      </PageHeader>
      <div role="tablist" aria-label={t("tabsLabel")} className="mb-6 flex gap-1 border-b border-(color:--line)">
        {TABS.map((id) => {
          const Icon = ICONS[id];
          return (
            <button key={id} ref={(node) => { tabRefs.current[id] = node; }} type="button" role="tab" id={`connectors-tab-${id}`} aria-selected={tab === id} aria-controls={`connectors-panel-${id}`} tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)} onKeyDown={onTabKey}
              className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-sm font-semibold ${FOCUS} ${tab === id ? "border-(color:--lime-dark) text-(color:--ink)" : "border-transparent text-(color:--muted) hover:text-(color:--ink)"}`}>
              <Icon size={16} strokeWidth={1.8} aria-hidden="true" />{t(`${id}Title`)}
            </button>
          );
        })}
      </div>
      <div key={generation} className="max-w-3xl">
        <section role="tabpanel" id="connectors-panel-personal" aria-labelledby="connectors-tab-personal" data-testid="connectors-personal" hidden={tab !== "personal"} className="grid gap-8">
          <p className="m-0 text-sm text-(color:--muted)">{t("personalNote")}</p>
          <CustomConnectorsPanel mcp={mcp} businessId={business?.id ?? ""} fixedScope="account" />
          <ConnectedAppsPanel />
        </section>
        <section role="tabpanel" id="connectors-panel-business" aria-labelledby="connectors-tab-business" data-testid="connectors-business" hidden={tab !== "business"} className="grid gap-8">
          <p className="m-0 text-sm text-(color:--muted)">{business ? t("businessNote", { name: business.name }) : t("businessNone")}</p>
          {business ? <CustomConnectorsPanel mcp={mcp} businessId={business.id} fixedScope="business" /> : null}
        </section>
      </div>
    </>
  );
}
