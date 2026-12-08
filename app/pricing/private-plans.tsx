"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { getSession } from "@/lib/client/session";
import { PlanBadge } from "./plan-badge";

export type PrivatePlanCard = { id: string; name: string; userId: string; price: string; usdPrice: string; features: string[]; action: ReactNode };

/** Tarjetas de planes privados: solo se pintan para el usuario al que el plan fue asignado (la sesión se resuelve en cliente, el shell sigue estático). */
export function PrivatePlans({ plans }: { plans: PrivatePlanCard[] }) {
  const t = useTranslations("Pricing");
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getSession().then((session) => { if (live) setUserId(session.user ? String(session.user.id) : null); }, () => {});
    return () => { live = false; };
  }, []);
  return plans.filter((plan) => userId !== null && plan.userId === userId).map((plan) => (
    <li key={plan.id} className="price-plan" data-private-plan={plan.id}>
      <div className="price-plan-top">
        <h2 className="text-[20px]! font-[680]! leading-[1.3]! tracking-[-.03em]!">{plan.name}</h2>
        <PlanBadge planId={plan.id} featured={false} />
      </div>
      <p className="price-plan-amount [&>strong]:text-[clamp(24px,2.3vw,32px)]! [&>strong]:whitespace-nowrap">
        <strong>{plan.price}</strong>
        <span>{t("perMonth")}</span>
        <span className="basis-full">{plan.usdPrice}</span>
      </p>
      <ul className="price-plan-features">
        {plan.features.map((feature) => (
          <li key={feature}><Check size={16} aria-hidden="true" />{feature}</li>
        ))}
      </ul>
      {plan.action}
    </li>
  ));
}
