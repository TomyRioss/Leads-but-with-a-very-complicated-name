"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CheckCheck, Info } from "lucide-react";
import { TEMPLATE_SAMPLE, templatePreview, type TemplateChannel } from "@/lib/proposal-templates";
import { parseWhatsAppFormat, type WaNode } from "@/lib/whatsapp-format";

// Formato de WhatsApp como elementos React (nunca innerHTML).
function renderWa(nodes: WaNode[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text": return node.text;
      case "bold": return <strong key={index}>{renderWa(node.children)}</strong>;
      case "italic": return <em key={index}>{renderWa(node.children)}</em>;
      case "strike": return <s key={index}>{renderWa(node.children)}</s>;
      case "code": return <code key={index} className="rounded bg-(--ash-950)/10 px-1 font-mono text-[0.92em]">{node.text}</code>;
      case "mono": return <code key={index} className="my-0.5 block rounded bg-(--ash-950)/10 px-2 py-1 font-mono text-[0.92em]">{node.text}</code>;
    }
  });
}

/** Vista previa en vivo de la plantilla tal como la vería quien la recibe, con datos de ejemplo. */
export function TemplatePreview({ channel, subject, body, businessName, businessDomain, className = "" }: {
  channel: TemplateChannel;
  subject: string;
  body: string;
  businessName: string;
  businessDomain: string;
  className?: string;
}) {
  const t = useTranslations("Templates.dialog.preview");
  const business = { name: businessName, domain: businessDomain };
  const text = templatePreview(body, business);
  const sender = businessName.trim() || TEMPLATE_SAMPLE.mi_negocio;
  const empty = !text.trim();
  return (
    <aside aria-label={t("title")} data-testid="template-preview" className={`grid min-w-0 content-start gap-2 ${className}`}>
      <p className="text-xs font-semibold text-(color:--ash-800)">{t("title")}</p>
      {channel === "gmail" ? (
        <div className="grid gap-3 rounded-lg border border-(color:--line) bg-(--paper) p-4">
          <p data-testid="preview-subject" className="text-base font-semibold tracking-tight [overflow-wrap:anywhere]">{templatePreview(subject, business).trim() || t("noSubject")}</p>
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-(--ash-200) text-sm font-semibold text-(color:--ash-800)">{sender.slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0 text-xs">
              <p className="truncate font-semibold text-(color:--ink)">{sender}</p>
              <p className="truncate text-(color:--muted)">{t("to", { name: TEMPLATE_SAMPLE.nombre_lead })}</p>
            </div>
          </div>
          <p data-testid="preview-body" className={`text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${empty ? "text-(color:--muted)" : "text-(color:--ink)"}`}>{empty ? t("empty") : text}</p>
        </div>
      ) : (
        <div className="grid gap-3 rounded-lg bg-(--ash-200) p-3">
          <p className="truncate text-xs font-semibold text-(color:--ash-700)">{TEMPLATE_SAMPLE.nombre_lead}</p>
          <div className="max-w-[92%] justify-self-end rounded-lg rounded-tr-none bg-[color-mix(in_srgb,var(--lime)_50%,var(--paper))] px-3 py-2 text-sm text-(color:--ink) shadow-sm">
            <p data-testid="preview-body" className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${empty ? "text-(color:--muted)" : ""}`}>{empty ? t("empty") : renderWa(parseWhatsAppFormat(text))}</p>
            <p className="mt-1 flex items-center justify-end gap-1 text-[0.6875rem] text-(color:--ash-700)">
              10:24<CheckCheck size={14} aria-hidden="true" />
            </p>
          </div>
        </div>
      )}
      <p className="flex items-start gap-1.5 text-xs text-(color:--muted)"><Info size={14} aria-hidden="true" className="mt-px shrink-0" />{t("sample")}</p>
    </aside>
  );
}
