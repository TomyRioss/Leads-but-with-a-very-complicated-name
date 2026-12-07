"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight, BadgeDollarSign, Building2, Contact, Check, ChevronDown, ChevronsLeft, ChevronsRight, ChevronsUpDown, Headset, LayoutDashboard, LogOut, Megaphone, Menu, MessageSquare, Plug, Plus, Send, ShieldCheck, Sparkles, Stars, Users, X } from "lucide-react";
import { BrandLogo, BrandMark } from "@/app/brand-logo";
import { LanguageSwitcher } from "@/app/language-switcher";
import { FeedbackDialog } from "@/app/feedback-dialog";
import { IntegrationsDialog, OPEN_INTEGRATIONS_EVENT } from "@/app/integrations-dialog";
import { OPEN_FEEDBACK_EVENT, type FeedbackPrefill } from "@/app/error-report";
import { getSession, loadPlanName, usePlanName } from "@/lib/client/session";
import { Link, useRouter } from "@/i18n/navigation";
import { Popover, usePopover } from "@/app/ui/popover";
import { ProposalsNavGroup } from "@/app/proposals-nav-group";
import { SidebarOnboarding } from "@/app/sidebar-onboarding";
import { Favicon } from "@/app/[locale]/explorar/explore-steps";
import { LEADTA_WHATSAPP } from "@/lib/plans";
import { roleIn, useTeamAccess, withMemberBusinesses, type TeamRole } from "@/app/team-access";
import { ACTIVE_BUSINESS_EVENT, claimInitialBusinessesFetch, loadBusinesses, readBusinessCache, subscribeBusinesses, writeBusinessCache } from "@/app/active-business";

export { ACTIVE_BUSINESS_EVENT, useActiveBusinessId } from "@/app/active-business";

type AppSidebarProps = {
  active: "leadSuite" | "crm" | "leadtita" | "integrations" | "businesses" | "campaigns" | "proposals" | "inbox" | "teams" | "connectors" | "plans";
  /** null while the session loads: renders a same-size skeleton for account and credits. */
  user: { email: string; credits: number } | null;
  onSignOut: () => void | Promise<void>;
  /** Mensaje cuando el cierre de sesión falló: la sesión sigue activa. */
  signOutError?: string;
};

const COLLAPSED_KEY = "leadta.sideNavCollapsed";
// Runs while the HTML is parsed, before the first paint: adds a marker in <head> that CSS uses to
// show the rail until React hydrates (React 19 tolerates extra nodes in <head>).
const BOOT_SCRIPT = `try{if(localStorage.getItem("${COLLAPSED_KEY}")==="1"){document.documentElement.setAttribute("data-side-nav-boot-collapsed","")}}catch(e){}`;
// After the first hydration, later mounts (client navigation) read storage directly and skip the script.
let hydrated = false;

// Fallback when storage is blocked (private mode): the toggle still works for this tab.
let memoryCollapsed = false;
function readCollapsed() {
  try { return localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return memoryCollapsed; }
}

const collapseListeners = new Set<() => void>();
function subscribeCollapsed(listener: () => void) {
  collapseListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => { collapseListeners.delete(listener); window.removeEventListener("storage", listener); };
}
function writeCollapsed(next: boolean) {
  memoryCollapsed = next;
  try { localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0"); } catch { /* storage blocked: memory fallback */ }
  document.documentElement.removeAttribute("data-side-nav-boot-collapsed");
  collapseListeners.forEach((listener) => listener());
}

// Private workspace sections ("Mis negocios / campañas / propuestas"): what an /explorar run leaves in the account.
const WORKSPACE_NAV = [
  { key: "businesses", href: "/negocios", label: "navBusinesses", Icon: Building2 },
  { key: "campaigns", href: "/campanas", label: "navCampaigns", Icon: Megaphone },
  { key: "proposals", href: "/propuestas", label: "navProposals", Icon: Send },
] as const;

// Ítems propios (no .side-nav-item): el menú vive dentro del nav y el modo colapsado ocultaría sus textos.
const SWITCHER_ITEM = "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-3 text-left text-sm font-[560] text-(color:--ink) hover:bg-(--ash-50) disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(color:--ink)";

// Ítems del menú de cuenta: propios (no .side-nav-item) por la misma razón. Hover/foco sutiles, foco por teclado visible.
const ACCOUNT_ITEM = "flex min-h-10 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 text-left text-sm font-[560] text-(color:--ink) no-underline transition-colors duration-150 hover:bg-(--ash-50) focus-visible:bg-(--ash-100) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-950) aria-[current=page]:bg-[color-mix(in_srgb,var(--lime)_55%,var(--paper))] aria-[current=page]:font-bold";
const ACCOUNT_ICON = "shrink-0 text-(color:--ash-700) group-aria-[current=page]:text-(color:--ash-950)";
const ACCOUNT_SEPARATOR = "my-1 h-px bg-(--ash-150)";

/** Ícono del rol en un negocio ajeno: ventas (vendedor) o escudo (admin). El dueño no lleva ícono. */
// Email en dos líneas: usuario arriba (se recorta) y dominio abajo (el nombre accesible lo da el aria-label del botón).
function EmailText({ email }: { email: string }) {
  const at = email.lastIndexOf("@");
  if (at < 1) return <span className="profile-email"><span className="profile-email-local">{email}</span></span>;
  return (
    <span className="profile-email">
      <span className="profile-email-local">{email.slice(0, at)}</span>
      <span className="profile-email-domain">{email.slice(at)}</span>
    </span>
  );
}

function RoleBadge({ role }: { role: TeamRole }) {
  const t = useTranslations("Teams.roles");
  if (role === "owner") return null;
  const Icon = role === "seller" ? BadgeDollarSign : ShieldCheck;
  return (
    <span role="img" aria-label={t(role)} title={t(role)} data-role={role} className="grid size-6 shrink-0 place-items-center rounded-md bg-(--ash-100) text-(color:--ash-700)">
      <Icon size={15} strokeWidth={1.9} aria-hidden="true" />
    </span>
  );
}

/** Pastilla "Starter": la función pide al menos el plan Starter. */
export function StarterPill() {
  return <span data-starter-pill="" className="shrink-0 rounded-full bg-(--ash-950) px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-(--lime)">Starter</span>;
}

/** Selector del negocio activo: lista de GET /api/businesses, cambia con PATCH /api/businesses/active. */
function BusinessSwitcher({ tip, onNavigate }: { tip: (label: string) => string | undefined; onNavigate: () => void }) {
  const t = useTranslations("BusinessSwitcher");
  const roles = useTranslations("Teams.roles");
  const router = useRouter();
  const menu = usePopover({ menu: true });
  const closeMenu = menu.close;
  const list = useSyncExternalStore(subscribeBusinesses, readBusinessCache, () => null);
  const [failed, setFailed] = useState(false);
  const [switching, setSwitching] = useState("");
  const [error, setError] = useState("");
  const access = useTeamAccess();

  useEffect(() => {
    // Sin abortar: el pedido llena la caché compartida aunque este montaje ya no exista (modo estricto, navegación).
    const load = () => { void loadBusinesses().then((ok) => setFailed(!ok && !readBusinessCache())); };
    if (claimInitialBusinessesFetch()) load();
    window.addEventListener(ACTIVE_BUSINESS_EVENT, load);
    return () => window.removeEventListener(ACTIVE_BUSINESS_EVENT, load);
  }, []);

  async function select(id: string) {
    if (!list || switching) return;
    if (id === list.activeId) { closeMenu(); return; }
    setSwitching(id);
    setError("");
    try {
      const response = await fetch("/api/businesses/active", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessId: id }) });
      if (!response.ok) throw new Error(String(response.status));
      const payload = await response.json().catch(() => ({})) as { activeId?: string };
      writeBusinessCache({ ...list, activeId: payload.activeId || id });
      closeMenu();
      router.refresh();
      window.dispatchEvent(new Event(ACTIVE_BUSINESS_EVENT));
    } catch {
      setError(t("error"));
    } finally {
      setSwitching("");
    }
  }

  if (failed) return null;
  if (!list) return <span className="side-nav-item side-nav-skeleton" aria-hidden="true" />;
  const businesses = withMemberBusinesses(list.businesses, access.memberships);
  if (businesses.length === 0) {
    if (!access.canCreateBusiness) return null;
    return (
      <Link title={tip(t("createBusiness"))} className="side-nav-item border border-dashed border-(color:--ash-300)" href="/negocios?nuevo=1" onClick={onNavigate}>
        <Plus className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
        <span>{t("createBusiness")}</span>
      </Link>
    );
  }
  const active = businesses.find((item) => item.id === list.activeId) ?? businesses[0];
  const activeRole = roleIn(access, active.id);
  return (
    <div className="side-nav-business grid grid-cols-1 gap-1.5">
      {/* Label visible del selector (su texto encabeza el aria-label del botón); se oculta con el sidebar colapsado. */}
      <span aria-hidden="true" className="px-1 pt-2 text-xs font-medium min-[901px]:pt-0 text-(color:--muted) min-[901px]:[.side-nav[data-collapsed=true]_&]:hidden min-[901px]:[html[data-side-nav-boot-collapsed]_.side-nav:not([data-collapsed])_&]:hidden">{t("label")}</span>
      <button {...menu.triggerProps} type="button" aria-haspopup="menu" aria-label={`${t("label")}: ${active.name}${activeRole === "owner" ? "" : ` (${roles(activeRole)})`}`} title={active.name} className="side-nav-item min-w-0 border-1! border-solid! border-(color:--lime-dark)! bg-transparent text-(color:--ink) hover:bg-(--ash-50) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-950)">
        <span className="side-nav-chip bg-transparent! shadow-none!" aria-hidden="true"><Favicon domain={active.domain} size={20} plain /></span>
        <span className="min-w-0 flex-1 truncate">{active.name}</span>
        <RoleBadge role={activeRole} />
        <ChevronDown className="side-nav-account-chevron" size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <Popover {...menu.popoverProps} role="menu" placement="bottom-start" matchAnchorWidth className="side-nav-account-menu max-h-[60dvh] min-w-64 overflow-y-auto" aria-label={t("menuLabel")}>
        {businesses.map((item) => {
          const isActive = item.id === active.id;
          return (
            <div key={item.id} className="flex min-w-0 items-center gap-1 pr-1">
              <button type="button" role="menuitem" className={`${SWITCHER_ITEM} flex-1${isActive ? " bg-(--lime) hover:bg-(--lime-dark)" : ""}`} aria-current={isActive ? "true" : undefined} disabled={Boolean(switching)} onClick={() => void select(item.id)}>
                <Favicon domain={item.domain} size={20} plain />
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <RoleBadge role={roleIn(access, item.id)} />
                {switching === item.id ? <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-(color:--ash-300) border-t-(color:--ink) motion-reduce:animate-none" aria-hidden="true" />
                  : isActive ? <Check size={16} strokeWidth={2.2} className="shrink-0 text-(color:--ink)" aria-label={t("active")} /> : null}
              </button>
            </div>
          );
        })}
        {error ? <p role="alert" className="px-3 py-1.5 text-xs text-[#8a1c12]">{error}</p> : null}
        {access.canCreateBusiness ? (
          <>
            <div className="my-1 border-t border-(color:--line)" role="separator" />
            {list.hasPaidPlan === false && list.canCreateBusiness === false ? (
              <div role="menuitem" aria-disabled="true" className={`${SWITCHER_ITEM} cursor-not-allowed text-(color:--muted) hover:bg-transparent`}>
                <Plus className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <span className="flex-1">{t("newBusiness")}</span>
                <StarterPill />
              </div>
            ) : (
              <Link role="menuitem" className={SWITCHER_ITEM} href="/negocios?nuevo=1" onClick={() => { closeMenu(); onNavigate(); }}>
                <Plus className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>{t("newBusiness")}</span>
              </Link>
            )}
          </>
        ) : null}
      </Popover>
    </div>
  );
}

/** Sidebar único de la app con sesión: colapsa en móvil, cierra con Escape o clic fuera. */
export function AppSidebar({ active, user, onSignOut, signOutError }: AppSidebarProps) {
  const t = useTranslations("UI");
  const s = useTranslations("Search");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  // null on the server and during hydration: the boot marker drives CSS until React reads storage right after.
  const collapsed = useSyncExternalStore<boolean | null>(subscribeCollapsed, readCollapsed, () => null);
  const [renderBoot] = useState(() => !hydrated);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // Owners get a shortcut back to /owner; the session promise is shared and cached, so this adds no request.
  const [isOwner, setIsOwner] = useState(false);
  useEffect(() => {
    let current = true;
    void getSession().then((result) => { if (current) setIsOwner(result.user?.role === "owner"); }, () => undefined);
    return () => { current = false; };
  }, []);
  const access = useTeamAccess();
  // Sin plan pago (el servidor ya trata al owner de la plataforma como pago): Conectores pide Starter.
  const gatedConnectors = useSyncExternalStore(subscribeBusinesses, () => readBusinessCache()?.hasPaidPlan === false, () => false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  // The chat's "+" menu opens the same modal through this event.
  useEffect(() => {
    const onOpen = () => setIntegrationsOpen(true);
    window.addEventListener(OPEN_INTEGRATIONS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_INTEGRATIONS_EVENT, onOpen);
  }, []);
  const [feedbackPrefill, setFeedbackPrefill] = useState<FeedbackPrefill | null>(null);
  // Active paid plan shown in the credits pill (shared store: one /api/subscriptions per tab while fresh); stays empty without one.
  const planName = usePlanName();
  const signedIn = Boolean(user);
  useEffect(() => { if (signedIn) loadPlanName(); }, [signedIn]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      setFeedbackPrefill((event as CustomEvent<FeedbackPrefill>).detail ?? null);
      setFeedbackOpen(true);
    };
    window.addEventListener(OPEN_FEEDBACK_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, onOpen);
  }, []);
  const account = usePopover({ menu: true });
  const setAccountOpen = account.setOpen;
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !navRef.current?.contains(event.target)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => { hydrated = true; }, []);

  const toggleCollapsed = useCallback(() => {
    setAccountOpen(false);
    writeCollapsed(!readCollapsed());
  }, [setAccountOpen]);

  // Ctrl+B / Cmd+B toggles the rail, except while typing.
  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "b" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      toggleCollapsed();
    }
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, [toggleCollapsed]);

  const close = () => { setOpen(false); setAccountOpen(false); };
  const isCollapsed = collapsed === true;
  const tip = (label: string) => (isCollapsed ? label : undefined);

  return (
    <>
      {renderBoot && <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />}
      <nav className="side-nav" id="side-nav" ref={navRef} data-open={open} data-collapsed={collapsed === null ? undefined : String(collapsed)} aria-label={s("mainNav")}>
        <div className="side-nav-head">
          <BrandLogo />
          <Link className="side-nav-mark" href="/" aria-label={s("homeLabel")}><BrandMark /></Link>
          <button
            type="button"
            className="side-nav-collapse"
            aria-expanded={!isCollapsed}
            aria-controls="side-nav-panel"
            aria-label={isCollapsed ? s("expandSidebar") : s("collapseSidebar")}
            title={`${isCollapsed ? s("expandSidebar") : s("collapseSidebar")} (Ctrl+B)`}
            onClick={toggleCollapsed}
          >
            {isCollapsed ? <ChevronsRight size={18} strokeWidth={1.8} aria-hidden="true" /> : <ChevronsLeft size={18} strokeWidth={1.8} aria-hidden="true" />}
          </button>
          {/* Mobile-only credits pill in the top bar; desktop shows it inside the sidebar list. */}
          {user ? (
            access.canBilling ? (
              <Link className="ml-auto mr-2 inline-flex h-11 items-center gap-1.5 rounded-[10px] bg-(--lime) px-3 text-sm text-(--ash-950) no-underline hover:bg-(--lime-dark) min-[901px]:hidden" href="/planes" aria-current={active === "plans" ? "page" : undefined} aria-label={s("creditsAria", { credits: user.credits })} title={s("creditsTitle")} onClick={close}>
                <Stars size={16} strokeWidth={1.8} aria-hidden="true" />
                <span className="capitalize">{t("t_bcc0da40b3")}</span>
                <strong>{user.credits.toLocaleString(locale === "es" ? "es-AR" : "en-US")}</strong>
              </Link>
            ) : (
              <span className="ml-auto mr-2 inline-flex h-11 items-center gap-1.5 rounded-[10px] bg-(--lime) px-3 text-sm text-(--ash-950) min-[901px]:hidden" aria-label={s("creditsAria", { credits: user.credits })}>
                <Stars size={16} strokeWidth={1.8} aria-hidden="true" />
                <span className="capitalize">{t("t_bcc0da40b3")}</span>
                <strong>{user.credits.toLocaleString(locale === "es" ? "es-AR" : "en-US")}</strong>
              </span>
            )
          ) : null}
          <button
            type="button"
            className="side-nav-toggle"
            aria-expanded={open}
            aria-controls="side-nav-panel"
            aria-label={open ? s("closeMenu") : s("openMenu")}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X size={20} strokeWidth={1.8} aria-hidden="true" /> : <Menu size={20} strokeWidth={1.8} aria-hidden="true" />}
          </button>
        </div>
        <div className="side-nav-panel" id="side-nav-panel">
          <BusinessSwitcher tip={tip} onNavigate={close} />
          <div className="side-nav-account">
            {user ? (
              <button {...account.triggerProps} type="button" className="side-nav-account-trigger" aria-haspopup="menu" aria-label={user.email} title={user.email}>
                <span className="side-nav-avatar-wrap" aria-hidden="true">
                  <span className="side-nav-avatar">{user.email.charAt(0).toUpperCase()}</span>
                  <span className="connection-dot" />
                </span>
                <EmailText email={user.email} />
                <ChevronsUpDown className="side-nav-account-chevron" size={14} strokeWidth={1.8} aria-hidden="true" />
              </button>
            ) : <span className="side-nav-account-trigger side-nav-skeleton" aria-hidden="true" />}
            {signOutError ? <p role="alert" className="m-0 px-2.5 pt-1.5 text-xs leading-snug text-[#b42318]">{signOutError}</p> : null}
            {user && (
              <Popover {...account.popoverProps} role="menu" placement="bottom-start" matchAnchorWidth className="side-nav-account-menu" aria-label={user.email}>
                <div className="flex items-center gap-3 px-2.5 pb-2.5 pt-2">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-(--lime) text-[15px] font-bold text-(color:--ash-950)" aria-hidden="true">{user.email.charAt(0).toUpperCase()}</span>
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate text-[13px] font-semibold text-(color:--ink)" title={user.email}>{user.email}</span>
                    {planName ? <span className="w-fit rounded-full bg-(--ash-950) px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-(--lime)">{planName}</span> : null}
                  </span>
                </div>
                <div role="separator" className={ACCOUNT_SEPARATOR} />
                {access.canManageTeam ? (
                  <Link role="menuitem" className={`group ${ACCOUNT_ITEM}`} href="/teams" aria-current={active === "teams" ? "page" : undefined} onClick={close}>
                    <Users className={ACCOUNT_ICON} size={18} strokeWidth={1.8} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{s("navTeams")}</span>
                  </Link>
                ) : null}
                {gatedConnectors ? (
                  <div role="menuitem" aria-disabled="true" className={`${ACCOUNT_ITEM} cursor-default! text-(color:--muted) hover:bg-transparent!`}>
                    <Plug className="shrink-0 text-(color:--ash-700) opacity-50" size={18} strokeWidth={1.8} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate opacity-50">{s("navConnectors")}</span>
                    <StarterPill />
                  </div>
                ) : (
                  <Link role="menuitem" className={`group ${ACCOUNT_ITEM}`} href="/conectores" aria-current={active === "connectors" ? "page" : undefined} onClick={close}>
                    <Plug className={ACCOUNT_ICON} size={18} strokeWidth={1.8} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{s("navConnectors")}</span>
                  </Link>
                )}
                <div role="separator" className={ACCOUNT_SEPARATOR} />
                <a role="menuitem" className={`group ${ACCOUNT_ITEM}`} href={`https://wa.me/${LEADTA_WHATSAPP}?text=${encodeURIComponent(s("salesSupportMessage"))}`} target="_blank" rel="noopener noreferrer" onClick={close}>
                  <Headset className={ACCOUNT_ICON} size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{s("salesSupport")}</span>
                  <ArrowUpRight className="shrink-0 text-(color:--ash-500)" size={14} strokeWidth={1.8} aria-hidden="true" />
                </a>
                <div role="separator" className={ACCOUNT_SEPARATOR} />
                <button type="button" role="menuitem" className={`side-nav-signout ${ACCOUNT_ITEM} text-[#b42318]! hover:bg-[#fff1f0]! focus-visible:bg-[#fff1f0]!`} onClick={() => { close(); writeBusinessCache(null); void onSignOut(); }}>
                  <LogOut className="shrink-0" size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{t("t_f394d0254e")}</span>
                </button>
              </Popover>
            )}
          </div>
          <ul className="side-nav-list">
            <li>
              {user && !access.canBilling ? (
              <span className="side-nav-item side-nav-credits cursor-default" aria-label={s("creditsAria", { credits: user.credits })}>
                <Stars className="menu-icon text-(color:--ash-950)!" size={18} strokeWidth={1.8} aria-hidden="true" />
                <span className="side-nav-credits-value"><span className="inline-block text-(color:--ash-950)"><strong>{user.credits.toLocaleString(locale === "es" ? "es-AR" : "en-US")}</strong> {t("t_bcc0da40b3")}</span></span>
              </span>
              ) : user ? (
              <Link className="side-nav-item side-nav-credits" href="/planes" aria-current={active === "plans" ? "page" : undefined} aria-label={s("creditsAria", { credits: user.credits })} title={s("creditsTitle")} onClick={close}>
                <Stars className="menu-icon text-(color:--ash-950)!" size={18} strokeWidth={1.8} aria-hidden="true" />
                <span className="side-nav-credits-value"><span className="inline-block text-(color:--ash-950)"><strong>{user.credits.toLocaleString(locale === "es" ? "es-AR" : "en-US")}</strong> {t("t_bcc0da40b3")}</span></span>
                {planName ? <span className="shrink-0 rounded-full bg-(--ash-950) px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-(--lime)">{planName}</span> : null}
                <span className="credits-add-sign text-(color:--ash-950)!" aria-hidden="true">+</span>
              </Link>
              ) : <span className="side-nav-item side-nav-credits side-nav-skeleton" aria-hidden="true" />}
            </li>
            {user ? <SidebarOnboarding onNavigate={close} /> : null}
            <li>
              {/* Leadtita: first and featured (lime icon chip, centered label). */}
              <Link title={tip(s("navLeadtita"))} className="side-nav-item side-nav-featured" href="/leadtita" aria-current={active === "leadtita" ? "page" : undefined} onClick={close}>
                <span className="side-nav-chip" aria-hidden="true"><Sparkles size={16} strokeWidth={2} /></span>
                <span className="side-nav-featured-label">{s("navLeadtita")}</span>
              </Link>
            </li>
            <li>
              <Link title={tip(s("navLeadSuite"))} className="side-nav-item" href="/lead-suite" aria-current={active === "leadSuite" ? "page" : undefined} onClick={close}>
                <LayoutDashboard className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>{s("navLeadSuite")}</span>
              </Link>
            </li>
            <li>
              <Link title={tip(s("navCrm"))} className="side-nav-item" href="/crm" aria-current={active === "crm" ? "page" : undefined} onClick={close}>
                <Contact className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>{s("navCrm")}</span>
              </Link>
            </li>
            {WORKSPACE_NAV.map(({ key, href, label, Icon }) => (
              <li key={key}>
                {key === "proposals" ? <ProposalsNavGroup active={active} tip={tip} onNavigate={close} /> : <Link title={tip(s(label))} className="side-nav-item" href={href} aria-current={active === key ? "page" : undefined} onClick={close}>
                  <Icon className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span>{s(label)}</span>
                </Link>}
              </li>
            ))}
          </ul>
          <div className="side-nav-bottom">
            {isOwner && (
              <Link title={tip(s("navOwnerPanel"))} className="side-nav-item" href="/owner" onClick={close}>
                <ShieldCheck className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>{s("navOwnerPanel")}</span>
              </Link>
            )}
            <button type="button" title={tip(s("feedback"))} className="side-nav-item side-nav-feedback" aria-haspopup="dialog" onClick={() => { close(); setFeedbackOpen(true); }}>
              <MessageSquare className="menu-icon" size={18} strokeWidth={1.8} aria-hidden="true" />
              <span className="text-[13px]">{s("feedback")}</span>
            </button>
            <div className="side-nav-foot">
              <LanguageSwitcher placement="top-start" />
            </div>
          </div>
        </div>
      </nav>
      <FeedbackDialog open={feedbackOpen} prefill={feedbackPrefill} onClose={() => setFeedbackOpen(false)} />
      <IntegrationsDialog open={integrationsOpen} onClose={() => setIntegrationsOpen(false)} returnTo={active === "leadtita" ? "/leadtita" : "/integraciones"} />
      {/* Not on /leadtita: the CTA points there and new users get the Leadtita tour on that page. */}
    </>
  );
}
