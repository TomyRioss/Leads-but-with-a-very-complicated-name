import type { ComponentType } from "react";
import { SiAtlassian, SiCalendly, SiClickup, SiLinear, SiMiro, SiNotion, SiPosthog, SiStripe, SiTodoist, SiTrello, SiWix } from "react-icons/si";
import type { McpMarketplaceItem } from "@/lib/mcp-marketplace";

// Logos oficiales (Simple Icons vía react-icons, CC0) con el color de marca del catálogo.
const LOGOS: Record<string, ComponentType<{ size?: number | string; color?: string }>> = {
  notion: SiNotion, atlassian: SiAtlassian, miro: SiMiro, linear: SiLinear, clickup: SiClickup,
  todoist: SiTodoist, trello: SiTrello, calendly: SiCalendly, stripe: SiStripe, wix: SiWix, posthog: SiPosthog,
};

/** Logo de marca en un recuadro neutro. Decorativo: el nombre siempre va en texto al lado. */
export function McpLogo({ item, size = 44 }: { item: McpMarketplaceItem; size?: number }) {
  const Logo = LOGOS[item.logo];
  return (
    <span className="grid shrink-0 place-items-center rounded-xl border border-(color:--line) bg-(--paper)" style={{ width: size, height: size }} aria-hidden="true">
      {Logo ? <Logo size={Math.round(size * 0.52)} color={item.brand} /> : null}
    </span>
  );
}
