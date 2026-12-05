import { useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronRight, CircleAlert, CircleCheck } from "lucide-react";
import { describeArguments, describeResult, type DisplayField, type DisplayLocale, type Segment } from "@/lib/mcp-display";

function Segments({ segments }: { segments: Segment[] }) {
  return segments.map((segment, index) => segment.href
    ? <a key={index} href={segment.href} target="_blank" rel="noopener noreferrer" className="font-semibold text-(color:--ink) underline decoration-(--ash-400) underline-offset-2 hover:decoration-(--ink) focus-visible:outline-2 focus-visible:outline-offset-2">{segment.text}</a>
    : <span key={index}>{segment.text}</span>);
}

function Fields({ fields }: { fields: DisplayField[] }) {
  return (
    <dl className="m-0 grid gap-2.5 rounded-[10px] bg-(--ash-50) px-3 py-2.5 text-sm">
      {fields.map((field, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs font-semibold text-(color:--muted)">{field.label}</dt>
          <dd className="m-0 whitespace-pre-wrap text-(color:--ink) [overflow-wrap:anywhere]"><Segments segments={field.segments} /></dd>
        </div>
      ))}
    </dl>
  );
}

export function McpArguments({ args }: { args: Record<string, unknown> }) {
  const t = useTranslations("leadSuiteChat.customMcp");
  const locale: DisplayLocale = useLocale() === "en" ? "en" : "es";
  const fields = describeArguments(args, locale);
  return fields.length ? <Fields fields={fields} /> : <p className="m-0 text-sm text-(color:--muted)">{t("noArguments")}</p>;
}

export function McpResult({ result, isError }: { result: string; isError: boolean }) {
  const t = useTranslations("leadSuiteChat.customMcp");
  const locale: DisplayLocale = useLocale() === "en" ? "en" : "es";
  const view = describeResult(result, locale, isError);
  const plain = "m-0 whitespace-pre-wrap rounded-[10px] bg-(--ash-50) px-3 py-2.5 text-sm leading-normal text-(color:--ink) [overflow-wrap:anywhere]";
  if (isError) return <p className={plain} aria-label={t("result")}>{view.error ?? t("errorFallback")}</p>;
  return (
    <div className="grid gap-2.5" aria-label={t("result")} role="group">
      {view.image ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote image from a user-connected server; next/image would need per-host config
        <img src={view.image.src} alt={view.image.alt} loading="lazy" referrerPolicy="no-referrer" className="max-h-72 w-auto max-w-full self-start rounded-[10px] border border-(--line) bg-(--paper) object-contain" />
      ) : null}
      {view.fields.length ? <Fields fields={view.fields} /> : null}
      {view.text ? <p className={plain}><Segments segments={view.text} /></p> : null}
    </div>
  );
}

/**
 * Used external-tool operation: a compact row (status icon, server · operation, chevron) that
 * expands to the data sent and the server's answer. Collapsed by default so raw answers stay out of the chat.
 */
export function McpUsageCard({ titleId, serverName, operation, args, result, isError }: { titleId: string; serverName: string; operation: string; args: Record<string, unknown>; result: string; isError: boolean }) {
  const t = useTranslations("leadSuiteChat.customMcp");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <article aria-labelledby={titleId} className="w-full max-w-[520px] overflow-hidden rounded-2xl border border-(--line) bg-(--paper)">
      <h3 id={titleId} className="sr-only">{t("title")}</h3>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3 py-2 text-left text-sm text-(color:--ink) hover:bg-(--ash-50) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--lime-dark)"
      >
        <span role="img" aria-label={t(isError ? "failed" : "done")} className={`grid size-7 flex-none place-items-center rounded-lg ${isError ? "bg-(--ash-100)" : "bg-(--lime)"} text-(color:--ink)`}>
          {isError ? <CircleAlert aria-hidden="true" size={15} /> : <CircleCheck aria-hidden="true" size={15} />}
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="truncate font-semibold">{serverName}</span>
          <span aria-hidden="true" className="text-(color:--muted)">·</span>
          <span className="truncate text-(color:--ash-700)">{operation}</span>
        </span>
        <ChevronRight aria-hidden="true" size={16} className={`flex-none text-(color:--ash-600) transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
      </button>
      {open ? (
        <div id={panelId} className="grid gap-3 border-t border-(--line) px-3 pb-3 pt-3">
          <div className="grid gap-1.5">
            <p className="m-0 text-xs font-semibold text-(color:--muted)">{t("arguments")}</p>
            <McpArguments args={args} />
          </div>
          <p className="m-0 flex items-center gap-2 text-[13.5px] font-semibold text-(color:--ink)">{t(isError ? "failed" : "done")}</p>
          <McpResult result={result} isError={isError} />
        </div>
      ) : null}
    </article>
  );
}
