"use client";

import { useTranslations } from "next-intl";
import { Building2, UserRound } from "lucide-react";
import { ConnectedAppsCard, CustomMcpCard, useActiveBusiness } from "@/app/[locale]/integraciones/integrations-view";
import { PageHeader } from "@/app/workspace/workspace-ui";

/** Conectores personalizados y MCP, separados en personales (cuenta) y de negocio (negocio activo). Reutiliza las tarjetas de /integraciones. */
export function ConnectorsView() {
  const t = useTranslations("Connectors");
  const { business, generation } = useActiveBusiness();
  return (
    <>
      <PageHeader id="connectors-title" title={t("title")} intro={t("intro")} />
      <div className="grid gap-10" key={generation}>
        <section aria-labelledby="connectors-personal" data-testid="connectors-personal" className="grid gap-4">
          <div>
            <h2 id="connectors-personal" className="flex items-center gap-2 text-lg font-semibold text-(color:--ink)"><UserRound size={18} strokeWidth={1.8} aria-hidden="true" />{t("personalTitle")}</h2>
            <p className="mt-1 text-sm text-(color:--muted)">{t("personalNote")}</p>
          </div>
          <div className="integrations-grid">
            <CustomMcpCard businessId={business?.id ?? ""} businessName={business?.name ?? ""} fixedScope="account" />
            <ConnectedAppsCard />
          </div>
        </section>
        <section aria-labelledby="connectors-business" data-testid="connectors-business" className="grid gap-4">
          <div>
            <h2 id="connectors-business" className="flex items-center gap-2 text-lg font-semibold text-(color:--ink)"><Building2 size={18} strokeWidth={1.8} aria-hidden="true" />{t("businessTitle")}</h2>
            <p className="mt-1 text-sm text-(color:--muted)">{business ? t("businessNote", { name: business.name }) : t("businessNone")}</p>
          </div>
          {business ? (
            <div className="integrations-grid">
              <CustomMcpCard businessId={business.id} businessName={business.name} fixedScope="business" />
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
