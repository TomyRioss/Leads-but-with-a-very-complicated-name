"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, KeyRound, LoaderCircle, QrCode, RefreshCw, ShieldAlert, Unplug } from "lucide-react";
import { SiWhatsapp } from "react-icons/si";
import "./google-drive-connect.css";
import "./whatsapp-connect.css";
import { useTeamAccess } from "@/app/team-access";
import { trackChannelConnected } from "@/lib/client/meta-pixel-session";

type WaState = "disconnected" | "connecting" | "qr" | "connected";
type Status = { configured: boolean; status: WaState; qrDataUrl: string | null; phone: string | null; sentThisMonth: number; monthlyLimit: number; queued: number };
type ErrorKind = "" | "load" | "worker" | "connect" | "disconnect" | "phone" | "pairing" | "rateLimited";
type LinkMode = "qr" | "code";
type Pairing = { code: string; at: number };

const BASE = "/api/integrations/whatsapp";
const POLL_MS = 2500;
const POLL_MAX_MS = 3 * 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** Other cards (page + chat) reload when one of them connects or disconnects. */
const STATUS_EVENT = "leadta:whatsapp-status";
/** El código de vinculación vence a los ~60 s. */
const CODE_TTL_MS = 60_000;
const MOBILE_QUERY = "(max-width: 767px)";
const PHONE_RE = /^[1-9][0-9]{7,14}$/;

const subscribeMobile = (notify: () => void) => {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const useIsMobile = () => useSyncExternalStore(subscribeMobile, () => window.matchMedia(MOBILE_QUERY).matches, () => false);

class HttpError extends Error {
  constructor(readonly status: number) { super(String(status)); }
}

/** Only the last 4 digits stay visible. */
export const maskPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  return digits.length > 4 ? `•••• ${digits.slice(-4)}` : digits;
};

/** WhatsApp (Baileys) link card: QR scan, daily usage and queue. Used on /integraciones and inline in Leadtita (`compact`). */
export function WhatsAppConnectCard({ compact = false, account, numberId, canManage }: {
  compact?: boolean;
  /** "own": el WhatsApp propio de un vendedor (sesión a su nombre) en vez del del negocio. */
  account?: "own";
  /** Un número concreto de la lista de números (whatsapp_numbers): todas las llamadas van a /numbers/<id>/<acción>. */
  numberId?: string;
  /** Con `numberId`: si el usuario puede vincular y desvincular ese número (lo decide el servidor). */
  canManage?: boolean;
}) {
  const t = useTranslations("integrations.whatsapp");
  const tInt = useTranslations("integrations");
  const access = useTeamAccess();
  // El vendedor no administra el WhatsApp del negocio, pero sí vincula el suyo.
  const canManageBusiness = numberId ? canManage === true : access.canManageBusiness || account === "own";
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const restoreFocusAfterConnect = useRef(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<ErrorKind>("");
  const [busy, setBusy] = useState<"" | "connect" | "disconnect">("");
  const [expired, setExpired] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [remainingMs, setRemainingMs] = useState(POLL_MAX_MS);
  const inFlight = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const pollStart = useRef(0);
  // En celular se vincula por defecto con código (no se puede escanear el QR con el mismo teléfono); en desktop, QR.
  const isMobile = useIsMobile();
  const [modeChoice, setModeChoice] = useState<LinkMode | null>(null);
  const mode: LinkMode = modeChoice ?? (isMobile ? "code" : "qr");
  const [phoneInput, setPhoneInput] = useState("");
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [codeLeftMs, setCodeLeftMs] = useState(CODE_TTL_MS);
  const [copied, setCopied] = useState(false);

  // Rutas del número elegido (o las históricas del negocio / del vendedor).
  const endpoint = useCallback((path: string) => numberId ? `${BASE}/numbers/${numberId}/${path}` : `${BASE}/${path}${account === "own" ? "?account=own" : ""}`, [numberId, account]);

  /** Single in-flight request: a new one aborts the previous. Resolves null when aborted by a newer request or by unmount; only a timeout or a real failure throws. */
  const call = useCallback(async <T,>(path: string, method: "GET" | "POST"): Promise<T | null> => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint(path), { method, cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new HttpError(response.status);
      return (await response.json()) as T;
    } catch (cause) {
      // Superseded (the newer request reports its own result) or unmounted: not an error. StrictMode's remount used to land here as "load".
      if (!mounted.current || (controller.signal.aborted && !timedOut)) return null;
      throw cause;
    } finally {
      window.clearTimeout(timer);
      if (inFlight.current === controller) inFlight.current = null;
    }
  }, [endpoint]);

  const failKind = (cause: unknown, fallback: ErrorKind): ErrorKind => (cause instanceof HttpError && cause.status === 503 ? "worker" : fallback);

  const load = useCallback(async () => {
    try {
      const next = await call<Status>("status", "GET");
      if (!next) return;
      setStatus(next);
      setError("");
    } catch (cause) {
      if (mounted.current) setError(failKind(cause, "load"));
    }
  }, [call]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; inFlight.current?.abort(); };
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial del estado
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onChange = () => void load();
    window.addEventListener(STATUS_EVENT, onChange);
    return () => window.removeEventListener(STATUS_EVENT, onChange);
  }, [load]);
  // Last status this card saw: the Meta Pixel ConnectChannel event needs a real connect (scan done), not a page that loads already connected.
  const lastWaStatus = useRef<WaState | null>(null);
  useEffect(() => {
    const now = status?.configured ? status.status : null;
    const before = lastWaStatus.current;
    lastWaStatus.current = now;
    if (now === "connected") {
      window.dispatchEvent(new Event(STATUS_EVENT));
      if (before !== null && before !== "connected") void trackChannelConnected("whatsapp");
    }
  }, [status?.configured, status?.status]);

  // Poll only while waiting for the scan, with the tab visible, for up to 3 minutes.
  const polling = Boolean(status?.configured) && (status?.status === "connecting" || status?.status === "qr") && !expired;
  useEffect(() => {
    if (!polling) { pollStart.current = 0; return; }
    if (!pollStart.current) pollStart.current = Date.now();
    let active = true;
    let timer: number | undefined;
    const schedule = () => { if (active && timer === undefined) timer = window.setTimeout(tick, POLL_MS); };
    async function tick() {
      timer = undefined;
      if (!active || document.visibilityState !== "visible") return;
      if (Date.now() - pollStart.current > POLL_MAX_MS) { setExpired(true); return; }
      if (!inFlight.current) await load();
      schedule();
    }
    const onVisibility = () => { if (document.visibilityState === "visible") schedule(); };
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [polling, load]);
  // Visible countdown until polling gives up and the code is shown as expired.
  useEffect(() => {
    if (!polling) return;
    const tick = () => setRemainingMs(Math.max(0, POLL_MAX_MS - (Date.now() - (pollStart.current || Date.now()))));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [polling]);

  async function connect() {
    restoreFocusAfterConnect.current = true;
    setBusy("connect");
    setError("");
    setExpired(false);
    pollStart.current = Date.now();
    try {
      const next = await call<Status>("connect", "POST");
      if (next) setStatus(next);
    } catch (cause) {
      if (mounted.current) setError(failKind(cause, "connect"));
    } finally {
      if (mounted.current) setBusy("");
    }
  }

  // Cuenta regresiva del código de vinculación.
  useEffect(() => {
    if (!pairing) return;
    const tick = () => setCodeLeftMs(Math.max(0, CODE_TTL_MS - (Date.now() - pairing.at)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [pairing]);

  async function requestCode() {
    const phone = phoneInput.replace(/\D/g, "");
    if (!PHONE_RE.test(phone)) { setError("phone"); return; }
    restoreFocusAfterConnect.current = true;
    setBusy("connect");
    setError("");
    setExpired(false);
    setCopied(false);
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const response = await fetch(endpoint("pairing-code"), {
        method: "POST", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }),
      });
      if (!response.ok) throw new HttpError(response.status);
      const { code } = (await response.json()) as { code: string };
      if (!mounted.current) return;
      pollStart.current = Date.now();
      setPairing({ code, at: Date.now() });
      setStatus((current) => (current ? { ...current, status: current.status === "disconnected" ? "connecting" : current.status } : current));
    } catch (cause) {
      if (!mounted.current) return;
      setError(cause instanceof HttpError && cause.status === 429 ? "rateLimited" : cause instanceof HttpError && cause.status === 400 ? "phone" : "pairing");
    } finally {
      window.clearTimeout(timer);
      if (inFlight.current === controller) inFlight.current = null;
      if (mounted.current) setBusy("");
    }
  }

  async function copyCode() {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.code);
      setCopied(true);
      window.setTimeout(() => { if (mounted.current) setCopied(false); }, 2000);
    } catch { /* sin permiso de portapapeles: el código sigue visible */ }
  }

  async function disconnect() {
    setBusy("disconnect");
    setError("");
    try {
      const result = await call<{ status: WaState }>("disconnect", "POST");
      if (!result) return;
      setConfirmDisconnect(false);
      setStatus((current) => (current ? { ...current, status: "disconnected", qrDataUrl: null, phone: null } : current));
      setPairing(null);
      window.dispatchEvent(new Event(STATUS_EVENT));
    } catch (cause) {
      if (mounted.current) setError(failKind(cause, "disconnect"));
    } finally {
      if (mounted.current) setBusy("");
    }
  }

  const state = status?.configured ? status.status : null;
  const codeForm = (
    <form className="wa-code-form" onSubmit={(event) => { event.preventDefault(); void requestCode(); }}>
      <label htmlFor={`${titleId}-phone`}>{t("code.phoneLabel")}</label>
      <input id={`${titleId}-phone`} className="wa-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder={t("code.phonePlaceholder")} value={phoneInput} onChange={(event) => setPhoneInput(event.target.value)} aria-invalid={error === "phone"} />
      <p className="wa-hint">{t("code.phoneHint")}</p>
      <button type="submit" className="gdrive-primary" disabled={busy !== "" || !phoneInput.trim()}>
        {busy === "connect" ? <LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> : <KeyRound size={16} aria-hidden="true" />} {t("code.get")}
      </button>
    </form>
  );
  const waiting = state === "connecting" || state === "qr";
  useLayoutEffect(() => {
    if (!restoreFocusAfterConnect.current || !state || state === "disconnected") return;
    restoreFocusAfterConnect.current = false;
    cardRef.current?.focus({ preventScroll: true });
  }, [state]);
  const announcement = !status ? t("loading")
    : !status.configured ? t("notConfigured")
    : expired && waiting ? t("expired")
    : t(`states.${status.status}`);

  return (
    <section ref={cardRef} tabIndex={-1} className={`gdrive-card wa-card${compact ? " gdrive-card-compact" : ""}`} aria-labelledby={titleId} aria-busy={!status}>
      <header className="gdrive-head">
        <span className={`gdrive-logo wa-brand-logo${state === "connected" ? " is-connected" : ""}`} aria-hidden="true"><SiWhatsapp size={22} /></span>
        <div className="gdrive-head-text">
          <h2 id={titleId}>WhatsApp</h2>
          <p>{state === "connected" && status?.phone ? t("connectedAs", { phone: maskPhone(status.phone) }) : t("description")}</p>
        </div>
        {state === "connected" && <span className="gdrive-badge">{t("connected")}</span>}
      </header>

      <p className="sr-only" role="status">{announcement}</p>

      {!status && !error && <p className="gdrive-state"><LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> {t("loading")}</p>}
      {error && (
        <p className="gdrive-error" role="alert">
          {t(`errors.${error}`)}
          {(!status || error === "load" || error === "worker") && busy === "" && (
            <button type="button" className="gdrive-link" onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> {t("retry")}</button>
          )}
        </p>
      )}

      {status && !status.configured && <p className="gdrive-state">{t("notConfigured")}</p>}

      {state === "disconnected" && !canManageBusiness && <p className="gdrive-state">{tInt("adminConnects")}</p>}
      {state === "disconnected" && canManageBusiness && (mode === "code" ? (
        <div className="wa-code">
          {codeForm}
          <button type="button" className="gdrive-link" onClick={() => setModeChoice("qr")}><QrCode size={14} aria-hidden="true" /> {t("code.useQr")}</button>
        </div>
      ) : (
        <div className="gdrive-actions">
          <button type="button" className="gdrive-primary" disabled={busy !== ""} onClick={() => void connect()}>
            {busy === "connect" ? <LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> : <QrCode size={16} aria-hidden="true" />} {t("connect")}
          </button>
          <button type="button" className="gdrive-link" onClick={() => setModeChoice("code")}><KeyRound size={14} aria-hidden="true" /> {t("code.useCode")}</button>
        </div>
      ))}

      {waiting && (expired ? (
        <div className="gdrive-actions">
          <p className="gdrive-state">{t("expired")}</p>
          <button type="button" className="gdrive-primary" disabled={busy !== ""} onClick={() => void (mode === "code" && phoneInput.trim() ? requestCode() : connect())}>
            {busy === "connect" ? <LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />} {t("newCode")}
          </button>
        </div>
      ) : mode === "code" ? (
        <div className="wa-code">
          {pairing ? (
            <>
              <p className="wa-code-value" aria-label={t("code.codeLabel")}>{pairing.code.slice(0, 4)}-{pairing.code.slice(4)}</p>
              <div className="gdrive-actions">
                <button type="button" className={`gdrive-secondary wa-copy${copied ? " is-active" : ""}`} onClick={() => void copyCode()}>
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? t("code.copied") : t("code.copy")}
                </button>
                <button type="button" className="gdrive-primary" disabled={busy !== ""} onClick={() => void requestCode()}>
                  {busy === "connect" ? <LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />} {t("newCode")}
                </button>
              </div>
              <p className="wa-expiry" role="timer">{codeLeftMs > 0 ? t("code.expiresIn", { seconds: Math.ceil(codeLeftMs / 1000) }) : t("code.expired")}</p>
              <ol className="wa-steps">
                <li>{t("steps.open")}</li>
                <li>{t("steps.devices")}</li>
                <li>{t("steps.link")}</li>
                <li>{t("code.stepPhone")}</li>
                <li>{t("code.stepType")}</li>
              </ol>
            </>
          ) : codeForm}
          <button type="button" className="gdrive-link" onClick={() => setModeChoice("qr")}><QrCode size={14} aria-hidden="true" /> {t("code.useQr")}</button>
        </div>
      ) : (
        <div className="wa-pair">
          <div className="wa-qr">
            {state === "qr" && status?.qrDataUrl
              // eslint-disable-next-line @next/next/no-img-element -- data URL generated per session; next/image adds nothing here
              ? <img src={status.qrDataUrl} alt={t("qrAlt")} width={208} height={208} />
              : <span className="gdrive-state"><LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> {t("generating")}</span>}
          </div>
          <ol className="wa-steps">
            <li>{t("steps.open")}</li>
            <li>{t("steps.devices")}</li>
            <li>{t("steps.link")}</li>
            <li>{t("steps.scan")}</li>
          </ol>
          {state === "qr" && status?.qrDataUrl && (
            <p className="wa-expiry">{t("expiresIn", { time: `${Math.floor(remainingMs / 60_000)}:${String(Math.floor(remainingMs / 1000) % 60).padStart(2, "0")}` })}</p>
          )}
          <button type="button" className="gdrive-link" onClick={() => setModeChoice("code")}><KeyRound size={14} aria-hidden="true" /> {t("code.useCode")}</button>
        </div>
      ))}

      {state === "connected" && status && (
        <>
          <dl className="wa-stats">
            <div><dt>{t("sentMonthLabel")}</dt><dd>{t("sentMonth", { sent: status.sentThisMonth, limit: status.monthlyLimit })}</dd></div>
            <div><dt>{t("queuedLabel")}</dt><dd>{t("queued", { count: status.queued })}</dd></div>
          </dl>
          {!canManageBusiness ? null : confirmDisconnect ? (
            <div className="gdrive-confirm" role="group" aria-label={t("disconnectTitle")}>
              <p>{t("disconnectBody")}</p>
              <div>
                <button type="button" className="gdrive-danger" disabled={busy !== ""} onClick={() => void disconnect()}>{busy === "disconnect" ? t("disconnecting") : t("disconnectConfirm")}</button>
                <button type="button" className="gdrive-secondary" disabled={busy !== ""} onClick={() => setConfirmDisconnect(false)}>{t("cancel")}</button>
              </div>
            </div>
          ) : (
            <button type="button" className="gdrive-link gdrive-disconnect" disabled={busy !== ""} onClick={() => setConfirmDisconnect(true)}>
              <Unplug size={14} aria-hidden="true" /> {t("disconnect")}
            </button>
          )}
        </>
      )}

      {status?.configured && (
        <p className="wa-risk"><ShieldAlert size={15} aria-hidden="true" /> <span>{t("risk")}</span></p>
      )}
    </section>
  );
}
