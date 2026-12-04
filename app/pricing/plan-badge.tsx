"use client";

import { useTranslations } from "next-intl";
import { useCurrentPlan } from "./current-plan";

/** Insignia de la tarjeta: "Plan actual" si es el plan del usuario, si no el aviso de recomendado (si lo hay). */
export function PlanBadge({ planId, featured }: { planId: string; featured: boolean }) {
  const t = useTranslations("Pricing");
  const current = useCurrentPlan() === planId;
  if (current) return <span className="price-plan-badge" data-current-plan>{t("currentPlanBadge")}</span>;
  return featured ? <span className="price-plan-badge">{t("featuredBadge")}</span> : null;
}
