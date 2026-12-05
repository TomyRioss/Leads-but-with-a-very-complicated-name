"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Building2, ChevronDown, Eye, LoaderCircle, Pencil, RefreshCw, ShieldCheck, UserRound, Zap } from "lucide-react";
import { FOCUS } from "@/app/workspace/workspace-ui";
import { humanizeOperation } from "@/lib/mcp-display";
import { referenceToolsFor } from "@/lib/mcp-marketplace-tools";
import type { McpMarketplaceItem } from "@/lib/mcp-marketplace";
import { useLeadtitaPermission, type LeadtitaPermission } from "../../lead-suite/chat-permissions";
import { toolConnection, toolState, type McpBusiness, type McpConnection, type McpScope } from "./use-mcp-connections";
import { useMcpTools, type McpRemoteTool } from "./use-mcp-tools";

/** Filas visibles de cada grupo antes de "Ver más". */
const VISIBLE_ROWS = 6;

type Row = { key: string; name: string; description?: string; readOnly: boolean };

/** "notion-create-pages" -> "Crear pages": sin el prefijo de la marca y en lenguaje natural (la descripción del servidor da el resto del contexto). */
function toolLabel(operation: string, itemId: string, locale: string) {
  const stripped = operation.replace(new RegExp(`^${itemId}[-_.]`, "i"), "") || operation;
  return humanizeOperation(stripped, locale === "en" ? "en" : "es");
}

function Badge({ readOnly }: { readOnly: boolean }) {
  const t = useTranslations("McpMarketplace");
  const Icon = readOnly ? Eye : Pencil;
  return (
    <span data-testid={readOnly ? "mcp-badge-read" : "mcp-badge-write"}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${readOnly ? "bg-(--ash-100) text-(color:--ash-700)" : "bg-(--paper) text-(color:--ink) ring-1 ring-(color:--ash-400)"}`}>
      <Icon size={11} aria-hidden="true" />{t(readOnly ? "toolsReadBadge" : "toolsWriteBadge")}
    </span>
  );
}

function Group({ rows, readOnly, permission }: { rows: Row[]; readOnly: boolean; permission: LeadtitaPermission }) {
  const t = useTranslations("McpMarketplace");
  const [open, setOpen] = useState(false);
  const shown = open ? rows : rows.slice(0, VISIBLE_ROWS);
  const auto = readOnly ? permission !== "ask" : permission === "danger";
  const RunIcon = auto ? Zap : ShieldCheck;
  return (
    <div data-testid={readOnly ? "mcp-tools-read" : "mcp-tools-write"} className="overflow-hidden rounded-xl border border-(color:--line) bg-(--paper)">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-(color:--line) bg-(--ash-50) px-4 py-3 sm:px-5">
        <h3 className="m-0 text-sm font-bold text-(color:--ink)">{t(readOnly ? "toolsReadTitle" : "toolsWriteTitle")}<span className="ml-2 font-semibold text-(color:--muted)">{t("toolsCount", { count: rows.length })}</span></h3>
        <p data-testid="mcp-tools-runmode" data-mode={auto ? "auto" : "ask"} className="m-0 inline-flex items-center gap-1.5 text-xs font-medium text-(color:--ash-700)"><RunIcon size={13} aria-hidden="true" />{t(auto ? "toolsAutoRun" : "toolsAskFirst")}</p>
      </div>
      <ul className="m-0 grid list-none divide-y divide-(color:--line) p-0">
        {shown.map((row) => (
          <li key={row.key} data-testid="mcp-tool-row" className="px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="text-sm font-semibold break-words text-(color:--ink)">{row.name}</span>
              <Badge readOnly={row.readOnly} />
            </div>
            {row.description && <p className="m-0 mt-1 max-w-prose text-[13px] leading-relaxed break-words text-(color:--ash-700)">{row.description}</p>}
          </li>
        ))}
      </ul>
      {rows.length > VISIBLE_ROWS && (
        <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={`flex min-h-11 w-full items-center justify-center gap-1.5 border-t border-(color:--line) text-[13px] font-semibold text-(color:--ash-700) hover:bg-(--ash-50) hover:text-(color:--ink) ${FOCUS}`}>
          <ChevronDown size={14} aria-hidden="true" className={open ? "rotate-180" : ""} />{open ? t("toolsShowLess") : t("toolsShowMore")}
        </button>
      )}
    </div>
  );
}

function Groups({ rows, permission }: { rows: Row[]; permission: LeadtitaPermission }) {
  const reads = rows.filter((row) => row.readOnly);
  const writes = rows.filter((row) => !row.readOnly);
  return (
    <div className="grid gap-3">
      {reads.length > 0 && <Group rows={reads} readOnly permission={permission} />}
      {writes.length > 0 && <Group rows={writes} readOnly={false} permission={permission} />}
    </div>
  );
}

/**
 * "Herramientas que suma a Leadtita": con la conexión activa, las herramientas reales del servidor (solo lectura, nada se ejecuta);
 * sin conexión, la lista curada de referencia del catálogo, o solo una nota si el conector no tiene lista curada.
 */
export function ToolsSection({ item, load, business, connections }: { item: McpMarketplaceItem; load: "loading" | "ready" | "error"; business: McpBusiness; connections: McpConnection[] }) {
  const t = useTranslations("McpMarketplace");
  const permissionNames = useTranslations("leadSuiteChat.permissions.options");
  const locale = useLocale();
  const permission = useLeadtitaPermission();
  const [picked, setPicked] = useState<McpScope | null>(null);

  const connected = (["account", "business"] as const).filter((scope) => !(scope === "business" && !business) && toolState(toolConnection(connections, item.id, scope)) === "connected");
  const scope = picked && connected.includes(picked) ? picked : (connected[0] ?? null);
  const connection = scope ? toolConnection(connections, item.id, scope) : undefined;
  const { state, retry } = useMcpTools(item.id, scope, business?.id, connection?.id);
  const reference = referenceToolsFor(item.id);

  const live = scope !== null;
  const rows: Row[] = state.status === "ready"
    ? state.tools.map((tool: McpRemoteTool) => ({ key: tool.name, name: toolLabel(tool.name, item.id, locale), description: tool.description, readOnly: tool.readOnly }))
    : reference.map((tool) => ({ key: tool.id, name: t(`itemTools.${item.id}.${tool.id}.name`), description: t(`itemTools.${item.id}.${tool.id}.description`), readOnly: tool.kind === "read" }));

  return (
    <section aria-labelledby="tool-tools" data-testid="mcp-tools" data-mode={live ? "connected" : "reference"} className="grid gap-4">
      <div className="grid gap-1.5">
        <h2 id="tool-tools" className="m-0 text-lg font-bold tracking-tight text-(color:--ink)">{t("toolsTitle")}</h2>
        <p className="m-0 max-w-prose text-[13px] leading-relaxed text-(color:--ash-700)">{t(live ? "toolsIntroConnected" : reference.length ? "toolsIntroReference" : "toolsGenericNote", { name: item.name })}</p>
      </div>

      {connected.length > 1 && (
        <div role="group" aria-label={t("toolsScopeLabel")} className="flex flex-wrap gap-2">
          {connected.map((option) => {
            const active = option === scope;
            const Icon = option === "account" ? UserRound : Building2;
            return (
              <button key={option} type="button" aria-pressed={active} onClick={() => setPicked(option)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold ${FOCUS} ${active ? "border-(color:--lime) bg-(--lime) text-(color:--ink)" : "border-(color:--line) bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"}`}>
                <Icon size={13} aria-hidden="true" />{option === "account" ? t("scopeAccount") : t("scopeBusiness", { name: business?.name ?? "" })}
              </button>
            );
          })}
        </div>
      )}

      {(load === "loading" || (live && state.status === "loading")) && (
        <p role="status" data-testid="mcp-tools-loading" className="m-0 flex items-center gap-2 text-sm text-(color:--muted)"><LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("toolsLoading", { name: item.name })}</p>
      )}

      {live && state.status === "error" && (
        <p role="alert" data-testid="mcp-tools-error" className="m-0 flex flex-wrap items-center gap-3 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">
          <AlertTriangle size={16} aria-hidden="true" />{t(state.reason === "rate_limited" ? "toolsErrorRate" : "toolsError", { name: item.name })}
          <button type="button" onClick={retry} className={`inline-flex min-h-9 items-center gap-1 rounded-md font-semibold underline underline-offset-2 ${FOCUS}`}><RefreshCw size={14} aria-hidden="true" />{t("toolsRetry")}</button>
        </p>
      )}

      {live && state.status === "ready" && state.tools.length === 0 && <p data-testid="mcp-tools-empty" className="m-0 rounded-xl border border-dashed border-(color:--line) px-4 py-5 text-sm text-(color:--ash-700)">{t("toolsEmpty", { name: item.name })}</p>}

      {load !== "loading" && (live ? state.status === "ready" && rows.length > 0 : reference.length > 0) && <Groups rows={rows} permission={permission} />}

      {live && state.status === "ready" && state.restricted && <p className="m-0 text-xs text-(color:--ash-700)">{t("toolsRestricted")}</p>}
      {live && state.status === "ready" && state.truncated && <p className="m-0 text-xs text-(color:--ash-700)">{t("toolsTruncated", { count: state.tools.length })}</p>}
      {!live && load !== "loading" && reference.length > 0 && <p data-testid="mcp-tools-reference-note" className="m-0 text-xs text-(color:--muted)">{t("toolsReferenceNote")}</p>}
      {live && state.status === "ready" && rows.length > 0 && <p data-testid="mcp-tools-permission-note" className="m-0 flex items-start gap-2 text-xs text-(color:--muted)"><ShieldCheck size={15} aria-hidden="true" className="mt-px shrink-0" />{t("toolsPermissionNote", { permission: permissionNames(permission) })}</p>}
    </section>
  );
}
