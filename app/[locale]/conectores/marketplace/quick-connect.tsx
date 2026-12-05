"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Building2, Check, LoaderCircle, Plus, RefreshCw, UserRound } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { FOCUS, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { MCP_CONNECTION_LIMIT, type McpMarketplaceItem } from "@/lib/mcp-marketplace";
import { startMcpConnect, type McpConnectFailure } from "./mcp-connect";
import type { McpLoad, McpScope, McpToolState, McpConnectionsState } from "./use-mcp-connections";

const BUTTON = `absolute top-3 right-3 grid size-9 place-items-center rounded-lg border ${FOCUS}`;

/** Botón "+" de la tarjeta: conecta rápido en un alcance. Conectada o con error lleva al detalle. */
export function QuickConnect({ item, state, load, hasPlan, business, connections, refresh }: { item: McpMarketplaceItem; state: McpToolState; load: McpLoad } & Pick<McpConnectionsState, "hasPlan" | "business" | "connections" | "refresh">) {
  const t = useTranslations("McpMarketplace");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<McpScope | "">("");
  const [failure, setFailure] = useState<McpConnectFailure | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    root.current?.querySelector<HTMLButtonElement>("[role='menuitem']:not(:disabled)")?.focus();
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const detail = `/conectores/marketplace/${item.id}` as const;
  if (state === "connected") {
    return (
      <Link href={detail} aria-label={t("quickConnected", { name: item.name })} data-testid={`mcp-quick-${item.id}`} data-kind="connected" className={`${BUTTON} group/tip border-(color:--lime-dark) bg-(--lime) text-(color:--ink) hover:bg-(--lime-dark)`}>
        <Check size={16} strokeWidth={3} aria-hidden="true" />
        <span aria-hidden="true" className="pointer-events-none absolute top-full right-0 mt-1 hidden rounded-md bg-(--ash-950) px-2 py-1 text-[11px] font-semibold whitespace-nowrap text-(color:--paper) group-hover/tip:block group-focus-visible/tip:block">{t("statusConnected")}</span>
      </Link>
    );
  }
  if (state === "error") {
    return (
      <Link href={detail} aria-label={t("quickReconnect", { name: item.name })} title={t("reconnect")} data-testid={`mcp-quick-${item.id}`} data-kind="error" className={`${BUTTON} border-[#f1c7c2] bg-[#fff6f5] text-[#8a1c12] hover:bg-(--paper)`}>
        <RefreshCw size={15} aria-hidden="true" />
      </Link>
    );
  }

  // Si el estado no cargó, no se sabe el plan: se ofrece la cuenta y el servidor decide. El negocio solo si se conoce.
  const known = load === "ready";
  const scopes: { scope: McpScope; allowed: boolean }[] = [
    { scope: "account", allowed: known ? hasPlan : true },
    ...(business ? [{ scope: "business" as const, allowed: Boolean(business.canManage && business.hasActivePlan) }] : []),
  ];
  const options = scopes.filter((entry) => entry.allowed);
  const used = (scope: McpScope) => connections.filter((connection) => connection.scope === scope).length;
  const noPlan = options.length === 0;

  function toggle() { setFailure(null); setOpen((value) => !value); }
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not(:disabled)") ?? [])];
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  }
  async function connect(scope: McpScope) {
    setFailure(null); setBusy(scope);
    const result = await startMcpConnect(item.id, scope, business?.id);
    if (result === null) return; // redirigiendo al proveedor
    setBusy(""); setFailure(result);
    if (result === "plan_required" || result === "already") void refresh(true);
  }

  return (
    <div ref={root} onKeyDown={onKeyDown} onBlur={(event) => { const next = event.relatedTarget as Node | null; if (next && !root.current?.contains(next)) setOpen(false); }}>
      <button ref={trigger} type="button" disabled={load === "loading"} aria-label={t("quickConnect", { name: item.name })} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        onClick={toggle} data-testid={`mcp-quick-${item.id}`} data-kind="connect"
        className={`${BUTTON} ${open ? "border-(color:--lime-dark) bg-(--lime)" : "border-(color:--line) bg-(--paper) hover:bg-(--ash-50)"} text-(color:--ink) disabled:cursor-not-allowed disabled:opacity-50`}>
        <Plus size={18} strokeWidth={2.5} aria-hidden="true" />
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={t("quickConnect", { name: item.name })} data-testid={`mcp-quick-menu-${item.id}`} className="absolute top-13 right-3 z-20 grid w-64 max-w-[calc(100vw-2rem)] gap-1 rounded-xl border border-(color:--line) bg-(--paper) p-2 shadow-lg">
          <p className="m-0 px-2 pt-1 pb-0.5 text-[11px] font-bold tracking-wide text-(color:--muted) uppercase">{t("quickConnectIn")}</p>
          {options.map(({ scope }) => {
            const atLimit = used(scope) >= MCP_CONNECTION_LIMIT;
            const Icon = scope === "account" ? UserRound : Building2;
            const label = scope === "account" ? t("scopeAccount") : t("scopeBusiness", { name: business?.name ?? "" });
            return (
              <button key={scope} type="button" role="menuitem" disabled={busy !== "" || atLimit} onClick={() => void connect(scope)} data-testid={`mcp-quick-${scope}-${item.id}`}
                className={`flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-semibold text-(color:--ink) hover:bg-(--lime) disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent ${FOCUS}`}>
                {busy === scope ? <LoaderCircle size={16} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Icon size={16} className="shrink-0 text-(color:--ash-700)" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate">{label}</span>
              </button>
            );
          })}
          {noPlan && <p className="m-0 px-2 py-1 text-xs text-(color:--ash-700)">{t("planRequired")}</p>}
          {noPlan && <Link href="/planes" className={`${SECONDARY_BUTTON} min-h-10`}>{t("viewPlans")}</Link>}
          {!noPlan && options.every(({ scope }) => used(scope) >= MCP_CONNECTION_LIMIT) && <p className="m-0 px-2 py-1 text-xs text-(color:--ash-700)">{t("errors.limit", { limit: MCP_CONNECTION_LIMIT })}</p>}
          {failure && failure !== "plan_required" && <p role="alert" className="m-0 px-2 py-1 text-xs font-medium text-[#8a1c12]">{t(`errors.${failure}`, { limit: MCP_CONNECTION_LIMIT })}</p>}
          {failure === "plan_required" && <p role="alert" className="m-0 px-2 py-1 text-xs font-medium text-[#8a1c12]">{t("planRequired")}</p>}
        </div>
      )}
    </div>
  );
}
