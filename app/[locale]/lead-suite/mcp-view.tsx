import { useLocale, useTranslations } from "next-intl";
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
