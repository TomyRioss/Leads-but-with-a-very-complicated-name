"use client";

import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import Image from "next/image";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2, Search, type LucideIcon } from "lucide-react";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import { isForActiveBusiness, syncActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { Link, useRouter } from "@/i18n/navigation";
import { mergePage, type AccountFilter, type BoxAccount, type BoxChannel, type BoxPage, type ChannelFilter } from "@/lib/message-boxes";
import { FOCUS, requestJson, useErrorMessage } from "@/app/workspace/workspace-ui";

// Piezas compartidas de Inbox y Outbox (Propuestas listas / Enviados): mismo encabezado (título, pestañas, contador, filtros, buscador),
// misma fila (avatar, nombre, fecha, contacto, insignias, canal) y mismo "Ver más". La fuente de verdad visual es la lista de "Propuestas listas".

const SEGMENT = `inline-flex items-center justify-center rounded-md font-semibold text-(color:--ash-700) hover:bg-(--ash-100) aria-pressed:bg-(--lime) aria-pressed:text-(color:--ink) aria-pressed:hover:bg-(--lime-dark) aria-[current=page]:bg-(--lime) aria-[current=page]:text-(color:--ink) aria-[current=page]:hover:bg-(--lime-dark) ${FOCUS}`;
const SEGMENT_MAIN = `${SEGMENT} min-h-9 px-3 text-sm`;
const SEGMENT_SMALL = `${SEGMENT} min-h-8 px-2.5 text-[13px]`;
const SEGMENTS = "inline-flex gap-1 rounded-lg border border-(color:--line) bg-(--ash-50) p-1";

/** Relleno horizontal de encabezado, filas y pie. `dense` = el subsidebar angosto de "Propuestas listas" en escritorio. */
const padX = (dense?: boolean) => (dense ? "px-4 sm:px-6 min-[901px]:px-5" : "px-4 sm:px-6");

/** Pestañas del Outbox: propuestas listas (/propuestas) y mensajes enviados (?view=sent). Links: la vista es parte de la URL. */
export function BoxTabs({ active }: { active: "proposals" | "sent" }) {
  const t = useTranslations("MessageBoxes");
  return (
    <nav aria-label={t("tabsAria")} className={SEGMENTS}>
      <Link href="/propuestas" aria-current={active === "proposals" ? "page" : undefined} className={SEGMENT_MAIN}>{t("tabProposals")}</Link>
      <Link href="/propuestas?view=sent" aria-current={active === "sent" ? "page" : undefined} className={SEGMENT_MAIN}>{t("tabSent")}</Link>
    </nav>
  );
}

function Segments<T extends string>({ label, value, options, onChange, labelOf }: { label: string; value: T; options: readonly T[]; onChange: (value: T) => void; labelOf: (value: T) => string }) {
  return (
    <div role="group" aria-label={label} className={SEGMENTS}>
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)} className={SEGMENT_SMALL}>{labelOf(option)}</button>
      ))}
    </div>
  );
}

type SellerFilterProps = {
  /** Vendedores que compartieron su WhatsApp (solo dueño/admin); con ninguno el filtro no se muestra. */
  sellers: readonly { id: string; name: string }[];
  seller: string;
  onSeller: (value: string) => void;
};

type FiltersProps = {
  account: AccountFilter;
  accountOptions: readonly AccountFilter[];
  onAccount: (value: AccountFilter) => void;
  channel: ChannelFilter;
  onChannel: (value: ChannelFilter) => void;
  sellerFilter?: SellerFilterProps;
  /** Outbox de dueño/admin: alternador Todos / Personal (solo si el servidor lo permite). */
  scope?: { value: "all" | "mine"; onChange: (value: "all" | "mine") => void } | null;
};

/** Alternador de cuenta (solo si el rol tiene más de una), de canal y, para dueño/admin, de vendedor. */
export function BoxFilters({ account, accountOptions, onAccount, channel, onChannel, sellerFilter, scope }: FiltersProps) {
  const t = useTranslations("MessageBoxes");
  const accountLabel = (value: AccountFilter) => t(value === "all" ? "accountAll" : value === "own" ? "accountOwn" : "accountBusiness");
  const channelLabel = (value: ChannelFilter) => t(value === "all" ? "channelAll" : value === "whatsapp" ? "channelWhatsapp" : "channelEmail");
  return (
    <div role="group" aria-label={t("filtersAria")} className="mt-3 flex flex-wrap items-center gap-2">
      {scope ? <Segments label={t("scopeLabel")} value={scope.value} options={["all", "mine"] as const} onChange={scope.onChange} labelOf={(value) => t(value === "all" ? "scopeAll" : "scopeMine")} /> : null}
      {accountOptions.length > 1 ? <Segments label={t("accountLabel")} value={account} options={accountOptions} onChange={onAccount} labelOf={accountLabel} /> : null}
      <Segments label={t("channelLabel")} value={channel} options={["all", "whatsapp", "email"] as const} onChange={onChannel} labelOf={channelLabel} />
      {sellerFilter && sellerFilter.sellers.length > 0 ? (
        <Segments
          label={t("sellerLabel")}
          value={sellerFilter.seller}
          options={["all", ...sellerFilter.sellers.map((item) => item.id)]}
          onChange={sellerFilter.onSeller}
          labelOf={(value) => (value === "all" ? t("sellerAll") : sellerFilter.sellers.find((item) => item.id === value)?.name || t("sellerUnnamed"))}
        />
      ) : null}
    </div>
  );
}

type BoxSearch = { value: string; onChange: (value: string) => void; label: string; placeholder: string };

/** Encabezado único: título con punto lime, pestañas, contador + chip, filtros y buscador (el buscador se pasa solo cuando hay algo que buscar). */
export function BoxHeader({ id, title, tabs, count, chip, filters, search, dense }: { id: string; title: string; tabs?: ReactNode; count?: string | null; chip?: ReactNode; filters?: ReactNode; search?: BoxSearch | null; dense?: boolean }) {
  return (
    <header className={`pb-4 ${dense ? "pt-6 min-[901px]:pt-8" : "pt-6"} ${padX(dense)}`}>
      <h1 id={id} className="text-2xl font-bold tracking-tight">{title}<span className="text-(color:--lime-dark)" aria-hidden="true">.</span></h1>
      {tabs ? <div className="mt-3">{tabs}</div> : null}
      {count || chip ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {count ? <span className="rounded-full border border-(color:--line) bg-(--ash-50) px-3 py-1 text-xs font-semibold text-(color:--ash-700)">{count}</span> : null}
          {chip}
        </div>
      ) : null}
      {filters}
      {search ? (
        <div className="relative mt-4">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(color:--muted)" />
          <input
            type="search"
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
            aria-label={search.label}
            placeholder={search.placeholder}
            className="min-h-10 w-full rounded-lg border border-(color:--line) bg-(--ash-50) py-2 pr-3 pl-9 text-sm placeholder:text-(color:--muted) focus-visible:border-(color:--ash-500) focus-visible:outline-2 focus-visible:outline-(color:--ink)"
          />
        </div>
      ) : null}
    </header>
  );
}

/** Contenedor de Inbox y Outbox > Enviados: el mismo panel que el subsidebar de "Propuestas listas" (papel, de borde a borde en móvil). */
export function BoxPanel({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <section aria-labelledby={labelledBy} className="mx-auto w-full max-w-3xl min-[901px]:px-6 min-[901px]:pt-8 min-[901px]:pb-16">
      <div className="min-h-[60dvh] border-b border-(color:--line) bg-(--paper) min-[901px]:overflow-hidden min-[901px]:rounded-xl min-[901px]:border">{children}</div>
    </section>
  );
}

const BADGE = "shrink-0 rounded-full px-2 py-0.5 text-[11px]";
const BADGE_TONE = {
  neutral: "bg-(--ash-150) font-semibold text-(color:--ash-800)",
  strong: "bg-(--ash-200) font-semibold text-(color:--ash-900)",
  muted: "bg-(--ash-200) font-semibold text-(color:--ash-700)",
  lime: "bg-(--lime) font-semibold text-(color:--ink)",
  danger: "bg-[#fde3e0] font-semibold text-[#8a1c12]",
  outline: "border border-(color:--line) font-medium text-(color:--muted)",
  outlineLime: "border border-(color:--lime-dark) font-medium text-(color:--ash-800)",
  tintLime: "border border-(color:--lime-dark) bg-[color-mix(in_srgb,var(--lime)_30%,var(--paper))] font-medium text-(color:--ash-900)",
} as const;
export type BadgeTone = keyof typeof BADGE_TONE;

/** Insignia de la fila: estado (Borrador, Enviada, Falló), origen (Propuesta, Leadtita) o cuenta. */
export function Badge({ tone, children, ...rest }: { tone: BadgeTone; children: ReactNode; "data-account"?: string }) {
  return <span {...rest} className={`${BADGE} ${BADGE_TONE[tone]}`}>{children}</span>;
}

/** Logo de marca del canal (WhatsApp / Gmail). `decorative`: la fila ya nombra el canal en texto oculto. */
export function ChannelMark({ channel, decorative }: { channel: BoxChannel | "gmail"; decorative?: boolean }) {
  const t = useTranslations("MessageBoxes");
  const whatsapp = channel === "whatsapp";
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": t(whatsapp ? "channelWhatsapp" : "channelEmail") };
  return whatsapp
    ? <SiWhatsapp size={16} {...a11y} className="mt-0.5 shrink-0 text-[#25D366]" />
    : <SiGmail size={16} {...a11y} className="mt-0.5 shrink-0 text-[#EA4335]" />;
}

/** Quién envió el ítem (modo Todos de dueño/admin): "Vos" o el nombre. Sin nombre no se muestra. */
export function AuthorChip({ author }: { author?: { name: string; mine: boolean } }) {
  const t = useTranslations("MessageBoxes");
  if (!author || (!author.mine && !author.name)) return null;
  return <Badge tone={author.mine ? "tintLime" : "neutral"} data-author={author.mine ? "me" : "other"}>{author.mine ? t("authorYou") : t("authorBy", { name: author.name })}</Badge>;
}

export function AccountChip({ account }: { account: BoxAccount }) {
  const t = useTranslations("MessageBoxes");
  return <Badge tone={account === "own" ? "tintLime" : "outline"} data-account={account}>{t(account === "own" ? "accountChipOwn" : "accountChipBusiness")}</Badge>;
}

/** Fecha corta de la fila ("4 dic"); vacía si el valor no es una fecha. */
export function useShortDate() {
  const format = useFormatter();
  return useCallback((value: string) => {
    const date = new Date(value);
    return value && !Number.isNaN(date.getTime()) ? format.dateTime(date, { day: "numeric", month: "short" }) : "";
  }, [format]);
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? "").join("") || "?";
}

/** Avatar redondo: la foto de perfil de WhatsApp si el servidor la tiene; si no carga (sin foto, privada, error) cae a las iniciales. */
export function Avatar({ name, src, size = 36 }: { name: string; src?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const [lastSrc, setLastSrc] = useState(src);
  // Otra fila reutilizando el componente (misma posición, otro lead): se vuelve a intentar la foto nueva.
  if (src !== lastSrc) {
    setLastSrc(src);
    setFailed(false);
  }
  return (
    <span className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-(--ash-150) text-xs font-semibold text-(color:--ash-800)" aria-hidden="true" data-avatar={src && !failed ? "photo" : "initials"}>
      {initials(name)}
      {src && !failed ? (
        <Image src={src} alt="" width={size} height={size} unoptimized loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" />
      ) : null}
    </span>
  );
}

type RowButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { [attribute: `data-${string}`]: string | undefined };

type RowProps = {
  name: string;
  /** Fecha ya formateada (día y mes) y su valor ISO. */
  date: string;
  dateTime?: string;
  /** Segunda línea (contacto o asunto) y, opcional, vista previa del texto. */
  meta?: ReactNode;
  preview?: string;
  badges?: ReactNode;
  channel: ReactNode;
  /** Foto de perfil (URL de la API); sin ella o si falla, iniciales. */
  avatarSrc?: string;
  /** Fila abierta en el detalle (solo escritorio): se resalta en lime. */
  current?: boolean;
  dense?: boolean;
  buttonProps: RowButtonProps;
};

/** Fila única: avatar con iniciales, nombre + fecha, contacto, vista previa, insignias y logo del canal a la derecha. */
export function BoxRow({ name, date, dateTime, meta, preview, badges, channel, avatarSrc, current, dense, buttonProps }: RowProps) {
  return (
    <li className="border-b border-(color:--ash-150) last:border-b-0">
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        {...buttonProps}
        className={`flex w-full items-start gap-3 py-3 text-left -outline-offset-2 focus-visible:outline-2 focus-visible:outline-(color:--ink) ${padX(dense)} ${current ? "min-[901px]:bg-[color-mix(in_srgb,var(--lime)_22%,var(--paper))] min-[901px]:shadow-[inset_3px_0_0_var(--lime-dark)]" : "hover:bg-(--ash-50)"}`}
      >
        <Avatar name={name} src={avatarSrc} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
            {date ? <time dateTime={dateTime} className="shrink-0 text-[11px] text-(color:--muted)">{date}</time> : null}
          </span>
          {meta ? <span className="mt-0.5 block truncate text-xs text-(color:--muted)">{meta}</span> : null}
          {preview ? <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-(color:--ash-700)">{preview}</span> : null}
          {badges ? <span className="mt-1.5 flex flex-wrap items-center gap-1.5">{badges}</span> : null}
        </span>
        {channel}
      </button>
    </li>
  );
}

/** Lista de filas bajo el encabezado, con el mismo filo superior. */
export function BoxList({ label, children }: { label: string; children: ReactNode }) {
  return <ul aria-label={label} className="border-t border-(color:--line)">{children}</ul>;
}

/** "Ver más": mismo botón de ancho completo para las tres listas. */
export function BoxLoadMore({ loading, onClick, dense, label, loadingLabel }: { loading: boolean; onClick: () => void; dense?: boolean; label?: string; loadingLabel?: string }) {
  const t = useTranslations("MessageBoxes");
  return (
    <div className={`border-t border-(color:--ash-150) py-4 ${padX(dense)}`}>
      <button
        type="button"
        onClick={onClick}
        disabled={loading}
        aria-busy={loading}
        className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-(color:--line) bg-(--ash-50) px-3 text-sm font-semibold text-(color:--ash-800) hover:bg-(--ash-100) disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-(color:--ink)"
      >
        {loading ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
        {loading ? loadingLabel ?? t("loadingMore") : label ?? t("loadMore")}
      </button>
    </div>
  );
}

/** Estado vacío dentro del panel: círculo lime con ícono, título, texto y, si corresponde, el llamado a la acción. */
export function BoxEmpty({ Icon, title, text, children }: { Icon: LucideIcon; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center py-8 text-center">
      <span className="mb-3 grid size-11 place-items-center rounded-full bg-(--lime) text-(color:--ink)" aria-hidden="true"><Icon size={20} /></span>
      <h2 className="text-lg font-bold tracking-tight">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-(color:--muted)">{text}</p>
      {children}
    </div>
  );
}

/** Estados dentro del panel (carga, vacío, error): con el mismo relleno lateral que el encabezado. */
export function BoxBody({ children, dense }: { children: ReactNode; dense?: boolean }) {
  return <div className={`border-t border-(color:--line) pt-4 pb-6 ${padX(dense)}`}>{children}</div>;
}

type BoxState<T> = { items: T[] | null; nextCursor: string | null; meta: Pick<BoxPage<T>, "accountOptions" | "account" | "accountReady" | "emailSync" | "sellers" | "scope" | "canToggleScope"> | null; error: string; loadingMore: boolean };
const EMPTY = { items: null, nextCursor: null, meta: null, error: "", loadingMore: false } as const;

type BoxArgs<T> = { endpoint: "inbox" | "outbox"; account: AccountFilter; channel: ChannelFilter; q?: string; /** Solo Inbox de dueño/admin: "all" o el id de un vendedor. */ seller?: string; /** Solo Outbox de dueño/admin: Todos (default) o Personal. */ scope?: "all" | "mine" | null; keyOf: (item: T) => string; atOf: (item: T) => string };

/**
 * Carga paginada de /api/lead-suite/<endpoint> del negocio activo: la primera página al entrar o cambiar de filtro/negocio (las respuestas viejas se descartan)
 * y "Ver más" con el cursor del servidor. Inbox une por lead (queda la respuesta más reciente), Outbox por id.
 */
export function useMessageBox<T>({ endpoint, account, channel, q = "", seller = "all", scope = null, keyOf, atOf }: BoxArgs<T>) {
  const errorMessage = useErrorMessage();
  const t = useTranslations("MessageBoxes");
  const router = useRouter();
  const businessId = useActiveBusinessId();
  const [state, setState] = useState<BoxState<T>>(EMPTY);
  const requestRef = useRef(0);

  const url = useCallback((cursor?: string) => {
    const search = new URLSearchParams({ account, channel });
    if (q) search.set("q", q);
    if (seller !== "all") search.set("seller", seller);
    if (scope) search.set("scope", scope);
    if (cursor) search.set("cursor", cursor);
    return `/api/lead-suite/${endpoint}?${search}`;
  }, [account, channel, endpoint, q, scope, seller]);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    // Los datos se descartan pero las opciones de cuenta se conservan: el alternador no parpadea al cambiar de filtro.
    setState((current) => ({ ...EMPTY, meta: current.meta }));
    const result = await requestJson<BoxPage<T>>(url());
    if (request !== requestRef.current) return;
    if (result.ok && !isForActiveBusiness(businessId, result.data.businessId)) {
      // Otro negocio activo que el de la caché: se alinea la caché y el cambio de id recarga.
      if (!(await syncActiveBusiness(String(result.data.businessId))) && request === requestRef.current) setState({ ...EMPTY, error: t("inbox.errLoad") });
      return;
    }
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setState((current) => ({ ...EMPTY, meta: current.meta, error: errorMessage(result.error, result.status) }));
    }
    const { items, nextCursor, accountOptions, account: effective, accountReady, emailSync, sellers, scope: appliedScope, canToggleScope } = result.data;
    setState({ items: mergePage<T>([], items, keyOf, atOf), nextCursor, meta: { accountOptions, account: effective, accountReady, emailSync, sellers, scope: appliedScope, canToggleScope }, error: "", loadingMore: false });
  }, [atOf, businessId, errorMessage, keyOf, router, t, url]);

  const loadMore = useCallback(async () => {
    if (!state.nextCursor || state.loadingMore) return;
    const request = requestRef.current;
    setState((current) => ({ ...current, loadingMore: true }));
    const result = await requestJson<BoxPage<T>>(url(state.nextCursor));
    if (request !== requestRef.current) return;
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setState((current) => ({ ...current, loadingMore: false, error: errorMessage(result.error, result.status) }));
    }
    setState((current) => ({ ...current, items: mergePage<T>(current.items ?? [], result.data.items, keyOf, atOf), nextCursor: result.data.nextCursor, loadingMore: false, error: "" }));
  }, [atOf, errorMessage, keyOf, router, state.loadingMore, state.nextCursor, url]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return { ...state, businessId, reload: load, loadMore };
}
