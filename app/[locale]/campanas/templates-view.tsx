"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { ChevronRight, Copy, FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { isForActiveBusiness, readBusinessCache, subscribeBusinesses, syncActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { CARD, EmptyState, ErrorBanner, FOCUS, LoadingState, PRIMARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { getMessageModelPresets, type MessageModelPreset } from "@/lib/message-model-presets";
import { TEMPLATE_CHANNELS, TEMPLATE_LIMITS, type ProposalTemplate, type TemplateChannel } from "@/lib/proposal-templates";
import { ChannelIcon, DeleteTemplateDialog, TemplateDialog } from "./template-dialog";
import { VariableText } from "./variable-highlight";
import { useTemplateError } from "./use-template-error";

type Filter = "all" | TemplateChannel;
type DialogState = { kind: "create" } | { kind: "duplicate"; preset: MessageModelPreset } | { kind: "edit"; template: ProposalTemplate } | { kind: "delete"; template: ProposalTemplate } | null;

const ICON_BUTTON = `inline-grid size-10 place-items-center rounded-lg text-(color:--ash-700) hover:bg-(--ash-100) hover:text-(color:--ink) ${FOCUS}`;

function TemplateCard({ template, onEdit, onDelete }: { template: ProposalTemplate; onEdit: () => void; onDelete: () => void }) {
  const t = useTranslations("Templates");
  const format = useFormatter();
  const titleId = `template-${template.id}`;
  return (
    <li className="min-w-0">
      <article aria-labelledby={titleId} className={`${CARD} flex h-full flex-col gap-3`}>
        <div className="flex items-start gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-(color:--line) bg-(--ash-50) px-2.5 py-1 text-xs font-semibold text-(color:--ash-800)">
            <ChannelIcon channel={template.channel} size={14} />{t(`channel.${template.channel}`)}
          </span>
          <span className="flex-1" />
          <button type="button" className={ICON_BUTTON} aria-label={t("editNamed", { name: template.name })} title={t("edit")} onClick={onEdit}><Pencil size={17} aria-hidden="true" /></button>
          <button type="button" className={`${ICON_BUTTON} hover:bg-[#fff6f5]! hover:text-[#8a1c12]!`} aria-label={t("deleteNamed", { name: template.name })} title={t("delete")} onClick={onDelete}><Trash2 size={17} aria-hidden="true" /></button>
        </div>
        <h2 id={titleId} className="text-lg font-semibold tracking-tight [overflow-wrap:anywhere]">{template.name}</h2>
        {template.channel === "gmail" ? (
          <p className="text-sm [overflow-wrap:anywhere]"><span className="font-semibold text-(color:--ash-700)">{t("subjectLabel")}: </span><VariableText text={template.subject} /></p>
        ) : null}
        <p className="line-clamp-6 text-sm leading-relaxed whitespace-pre-line text-(color:--ash-800) [overflow-wrap:anywhere]"><VariableText text={template.body} /></p>
        {template.updated ? (
          <p className="mt-auto pt-1 text-xs text-(color:--muted)">{t("updated", { date: format.dateTime(new Date(template.updated), { dateStyle: "medium" }) })}</p>
        ) : null}
      </article>
    </li>
  );
}

// Predefinida del sistema (vive en código, igual que en Lead Suite > Mensajes): solo lectura; se duplica para editarla.
function PresetCard({ preset, onDuplicate }: { preset: MessageModelPreset; onDuplicate: () => void }) {
  const t = useTranslations("Templates");
  const titleId = `preset-${preset.id}`;
  return (
    <li className="min-w-0" data-preset="">
      <article aria-labelledby={titleId} className={`${CARD} flex h-full flex-col gap-3`}>
        <div className="flex items-start gap-2">
          <span className="rounded-full bg-(--ash-150) px-2.5 py-1 text-xs font-bold text-(color:--ash-700)">{t("presetBadge")}</span>
          <span className="flex-1" />
          <button type="button" className={ICON_BUTTON} aria-label={t("duplicateNamed", { name: preset.name })} title={t("duplicate")} onClick={onDuplicate}><Copy size={17} aria-hidden="true" /></button>
        </div>
        <h2 id={titleId} className="text-lg font-semibold tracking-tight [overflow-wrap:anywhere]">{preset.name}</h2>
        {preset.scope ? <p className="-mt-2 text-xs text-(color:--muted)">{preset.scope}</p> : null}
        <p className="text-sm leading-relaxed whitespace-pre-line text-(color:--ash-800) [overflow-wrap:anywhere]">{preset.text}</p>
        {preset.context ? (
          <details className="group mt-auto text-xs text-(color:--ash-700)">
            <summary className={`flex min-h-8 w-fit cursor-pointer list-none items-center gap-1 rounded font-semibold hover:text-(color:--ink) ${FOCUS} [&::-webkit-details-marker]:hidden`}><ChevronRight aria-hidden="true" size={13} className="transition-transform group-open:rotate-90" />{t("presetContext")}</summary>
            <p className="mt-1 leading-relaxed [overflow-wrap:anywhere]">{preset.context}</p>
          </details>
        ) : null}
      </article>
    </li>
  );
}

export function TemplatesView() {
  const t = useTranslations("Templates");
  const locale = useLocale();
  const presets = useMemo(() => getMessageModelPresets(locale), [locale]);
  const router = useRouter();
  const errorMessage = useTemplateError();
  const businessId = useActiveBusinessId();
  const businesses = useSyncExternalStore(subscribeBusinesses, readBusinessCache, () => null);
  const activeBusiness = businesses?.businesses.find((item) => item.id === (businessId || businesses.activeId));
  const businessName = activeBusiness?.name ?? "";
  const businessDomain = activeBusiness?.domain ?? "";
  const [templates, setTemplates] = useState<ProposalTemplate[] | null>(null);
  const [hasBusiness, setHasBusiness] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [dialog, setDialog] = useState<DialogState>(null);
  const request = useRef(0);

  // Cambiar de negocio descarta la lista y el filtro del anterior.
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setTemplates(null);
    setError("");
    setFilter("all");
    setDialog(null);
  }

  const load = useCallback(async () => {
    const current = ++request.current;
    setError("");
    setUnavailable(false);
    setTemplates(null);
    const result = await requestJson<{ businessId: string; templates: ProposalTemplate[] }>("/api/proposal-templates");
    // Respuesta de otro negocio (cambio en vuelo): se descarta, la carga del nuevo ya está en curso.
    if (current !== request.current) return;
    if (result.ok && !isForActiveBusiness(businessId, result.data.businessId)) {
      // Otro negocio activo que el de la caché (p. ej. el reclamo de /explorar lo cambia en el servidor): se refresca la caché y el cambio de id recarga.
      // Si no se pudo alinear y esta sigue siendo la última petición, error con reintento en vez de cargar para siempre.
      if (!(await syncActiveBusiness(String(result.data.businessId))) && current === request.current) setError(t("errLoad"));
      return;
    }
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      if (result.error === "templates_unavailable") return setUnavailable(true);
      return setError(errorMessage(result.error, result.status, t("errLoad")));
    }
    setHasBusiness(Boolean(result.data.businessId));
    setTemplates(result.data.templates ?? []);
  }, [businessId, errorMessage, router, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // Las predefinidas sirven para cualquier canal: cuentan en todos los filtros y en el contador.
  const counts = useMemo(() => ({
    all: (templates?.length ?? 0) + presets.length,
    gmail: (templates?.filter((item) => item.channel === "gmail").length ?? 0) + presets.length,
    whatsapp: (templates?.filter((item) => item.channel === "whatsapp").length ?? 0) + presets.length,
  }), [templates, presets]);
  const visible = useMemo(() => (templates ?? []).filter((item) => filter === "all" || item.channel === filter), [templates, filter]);

  const upsert = (saved: ProposalTemplate) => {
    setTemplates((list) => [saved, ...(list ?? []).filter((item) => item.id !== saved.id)]);
    setDialog(null);
  };
  const remove = (id: string) => {
    setTemplates((list) => (list ?? []).filter((item) => item.id !== id));
    setDialog(null);
  };

  const ready = templates !== null && !unavailable && !error;
  const createButton = (
    <button type="button" className={PRIMARY_BUTTON} onClick={() => setDialog({ kind: "create" })} disabled={!ready || !hasBusiness}>
      <Plus size={16} aria-hidden="true" />{t("create")}
    </button>
  );

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <p className="min-w-0 max-w-2xl text-sm text-(color:--muted) sm:text-[15px]">{t("intro")}</p>
        <div className="flex flex-wrap items-center gap-2">
          {ready && hasBusiness ? <span className="rounded-full border border-(color:--line) bg-(--paper) px-3 py-1 text-xs font-semibold text-(color:--ash-700)">{t("count", { count: counts.all })}</span> : null}
          {createButton}
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {!templates && !error && !unavailable ? <LoadingState label={t("loading")} /> : null}
      {unavailable ? <EmptyState Icon={FileText} title={t("unavailableTitle")} text={t("unavailableText")} /> : null}
      {ready && !hasBusiness ? (
        <EmptyState Icon={FileText} title={t("noBusinessTitle")} text={t("noBusinessText")} cta={{ href: "/negocios?nuevo=1", label: t("noBusinessCta"), Icon: Plus }} />
      ) : null}

      {ready && hasBusiness ? (
        <>
          <div role="group" aria-label={t("filterLabel")} className="mb-4 flex flex-wrap gap-2">
            {(["all", ...TEMPLATE_CHANNELS] as const).map((item) => (
              <button key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(item)}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold ${FOCUS} ${filter === item ? "border-(color:--ash-950) bg-(--ash-950) text-(color:--paper)" : "border-(color:--line) bg-(--paper) text-(color:--ash-800) hover:bg-(--ash-50)"}`}>
                {item === "all" ? t("filterAll") : <><ChannelIcon channel={item} size={14} />{t(`channel.${item}`)}</>}
                <span className={`text-xs tabular-nums ${filter === item ? "text-(color:--ash-300)" : "text-(color:--muted)"}`}>{counts[item]}</span>
              </button>
            ))}
          </div>

          {templates?.length === 0 ? <p className="mb-4 text-sm text-(color:--muted)">{t("noOwn")}</p> : null}
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((template) => (
              <TemplateCard key={template.id} template={template} onEdit={() => setDialog({ kind: "edit", template })} onDelete={() => setDialog({ kind: "delete", template })} />
            ))}
            {presets.map((preset) => (
              <PresetCard key={preset.id} preset={preset} onDuplicate={() => setDialog({ kind: "duplicate", preset })} />
            ))}
          </ul>
        </>
      ) : null}

      {dialog?.kind === "create" ? <TemplateDialog template={null} initialChannel={filter === "all" ? "gmail" : filter} businessName={businessName} businessDomain={businessDomain} onClose={() => setDialog(null)} onSaved={upsert} /> : null}
      {dialog?.kind === "duplicate" ? <TemplateDialog key={dialog.preset.id} template={null} seed={{ name: t("copyName", { name: dialog.preset.name }).slice(0, TEMPLATE_LIMITS.name), body: dialog.preset.text }} initialChannel={filter === "all" ? "gmail" : filter} businessName={businessName} businessDomain={businessDomain} onClose={() => setDialog(null)} onSaved={upsert} /> : null}
      {dialog?.kind === "edit" ? <TemplateDialog key={dialog.template.id} template={dialog.template} initialChannel={dialog.template.channel} businessName={businessName} businessDomain={businessDomain} onClose={() => setDialog(null)} onSaved={upsert} /> : null}
      {dialog?.kind === "delete" ? <DeleteTemplateDialog key={dialog.template.id} template={dialog.template} onClose={() => setDialog(null)} onDeleted={remove} /> : null}
    </div>
  );
}
