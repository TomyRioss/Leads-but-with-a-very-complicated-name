"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Building2, Check, LoaderCircle, Plus, RefreshCw, Trash2, Unplug, UserRound, X } from "lucide-react";
import { SiWhatsapp } from "react-icons/si";
import "./google-drive-connect.css";
import { WhatsAppConnectCard } from "@/app/whatsapp-connect";

type Kind = "personal" | "business";
type WaState = "disconnected" | "connecting" | "qr" | "connected";
export type NumberItem = {
  id: string; kind: Kind; label: string; phone: string; status: WaState;
  sentThisMonth: number; queued: number; canManage: boolean; usable: boolean; isDefault: boolean;
};
export type NumbersPayload = {
  configured: boolean; persisted: boolean; role: string; numbers: NumberItem[];
  canAddBusiness: boolean; canAddPersonal: boolean; limits: { business: number; personal: number };
};
type Confirm = { id: string; action: "disconnect" | "remove" } | null;

const BASE = "/api/integrations/whatsapp/numbers";
/** Otras tarjetas de WhatsApp (página + chat) recargan cuando una se conecta o desconecta. */
const STATUS_EVENT = "leadta:whatsapp-status";
const REQUEST_TIMEOUT_MS = 15_000;

const STATUS_STYLE: Record<WaState, string> = {
  connected: "bg-(--lime) text-(color:--ash-950)",
  connecting: "bg-(--ash-150) text-(color:--ash-700)",
  qr: "bg-(--ash-150) text-(color:--ash-700)",
  disconnected: "bg-(--ash-100) text-(color:--ash-600)",
};

/**
 * Lista de números de WhatsApp del usuario en el negocio activo: sus personales y los del negocio, con tipo, estado, predeterminado,
 * vincular (QR o código, el mismo flujo de WhatsAppConnectCard) y desconectar. Los permisos los decide y aplica el servidor; acá solo se muestran.
 */
export function WhatsAppNumbersCard({ initial }: { /** Para pruebas y capturas: estado inicial sin pedirlo. */ initial?: NumbersPayload }) {
  const t = useTranslations("integrations.whatsapp.numbers");
  const titleId = useId();
  const [data, setData] = useState<NumbersPayload | null>(initial ?? null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState("");
  const [confirm, setConfirm] = useState<Confirm>(null);
  // Si la lista no se puede cargar la primera vez (servidor sin la ruta, error), queda la tarjeta de un solo número de siempre.
  const [fallback, setFallback] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(BASE, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error(String(response.status));
      const next = (await response.json()) as NumbersPayload;
      if (mounted.current) { setData(next); setError(""); setFallback(false); }
    } catch {
      if (mounted.current) setFallback(true);
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { if (!initial) void load(); }, [load, initial]);
  useEffect(() => {
    if (initial) return;
    const onChange = () => void load();
    window.addEventListener(STATUS_EVENT, onChange);
    return () => window.removeEventListener(STATUS_EVENT, onChange);
  }, [load, initial]);

  async function post(path: string, body?: unknown): Promise<Response | null> {
    try {
      return await fetch(path, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    } catch {
      return null;
    }
  }

  async function add(kind: Kind) {
    setBusy("add");
    setError("");
    const response = await post(BASE, { kind });
    if (!mounted.current) return;
    if (response?.ok) {
      const { id } = (await response.json()) as { id: string };
      setAdding(false);
      setLinking(id);
      await load();
    } else {
      setError(response?.status === 409 ? t("limit") : t("errors.add"));
    }
    if (mounted.current) setBusy("");
  }

  async function act(id: string, action: "default" | "disconnect" | "remove") {
    setBusy(`${action}:${id}`);
    setError("");
    const response = await post(`${BASE}/${id}/${action}`);
    if (!mounted.current) return;
    if (response?.ok) {
      setConfirm(null);
      if (action !== "default") setLinking((current) => (current === id ? "" : current));
      await load();
      if (action !== "default") window.dispatchEvent(new Event(STATUS_EVENT));
    } else {
      setError(action === "default" ? t("errors.default") : t("errors.action"));
    }
    if (mounted.current) setBusy("");
  }

  // Ya hubo datos y falla una recarga: se avisa sin perder la lista.
  const failedReload = fallback && data !== null;
  const numbers = data?.numbers ?? [];
  const canAdd = Boolean(data?.persisted && (data.canAddPersonal || data.canAddBusiness));

  if (fallback && !data) return <WhatsAppConnectCard />;

  return (
    <section className="gdrive-card" aria-labelledby={titleId} aria-busy={!data && !error} data-testid="wa-numbers">
      <header className="gdrive-head">
        <span className="gdrive-logo wa-brand-logo" aria-hidden="true"><SiWhatsapp size={22} /></span>
        <div className="gdrive-head-text">
          <h2 id={titleId}>{t("title")}</h2>
          <p>{t("description")}</p>
        </div>
        {canAdd && (
          <button type="button" className="gdrive-secondary inline-flex shrink-0 items-center gap-1.5" aria-expanded={adding} onClick={() => setAdding((open) => !open)} data-testid="wa-add">
            {adding ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} {adding ? t("cancel") : t("add")}
          </button>
        )}
      </header>

      {!data && !error && !fallback && <p className="gdrive-state" role="status"><LoaderCircle className="gdrive-spin" size={16} aria-hidden="true" /> {t("loading")}</p>}
      {(error || failedReload) && (
        <p className="gdrive-error" role="alert">
          {error || t("loadError")}
          <button type="button" className="gdrive-link" onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> {t("retry")}</button>
        </p>
      )}
      {data && !data.persisted && <p className="gdrive-hint">{t("unavailable")}</p>}

      {adding && data && (
        <div className="grid gap-2 rounded-xl border border-(--line) bg-(--ash-100) p-3" role="group" aria-label={t("addTitle")}>
          <p className="m-0 text-sm font-semibold text-(color:--ink)">{t("addTitle")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {data.canAddPersonal && (
              <button type="button" disabled={busy !== ""} onClick={() => void add("personal")} data-testid="wa-add-personal"
                className="grid cursor-pointer gap-0.5 rounded-lg border border-(--ash-300) bg-(--paper) p-3 text-left hover:border-(--lime-dark) disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950)">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-(color:--ink)"><UserRound size={15} aria-hidden="true" /> {t("addPersonal")}</span>
                <span className="text-xs text-(color:--muted)">{t("addPersonalHint")}</span>
              </button>
            )}
            {data.canAddBusiness && (
              <button type="button" disabled={busy !== ""} onClick={() => void add("business")} data-testid="wa-add-business"
                className="grid cursor-pointer gap-0.5 rounded-lg border border-(--ash-300) bg-(--paper) p-3 text-left hover:border-(--lime-dark) disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950)">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-(color:--ink)"><Building2 size={15} aria-hidden="true" /> {t("addBusiness")}</span>
                <span className="text-xs text-(color:--muted)">{t("addBusinessHint")}</span>
              </button>
            )}
          </div>
          {busy === "add" && <p className="gdrive-state m-0"><LoaderCircle className="gdrive-spin" size={14} aria-hidden="true" /> {t("adding")}</p>}
        </div>
      )}

      {data && numbers.length === 0 && <p className="gdrive-state">{t("empty")}</p>}
      {numbers.length > 0 && (
        <ul className="m-0 grid list-none gap-2.5 p-0" data-testid="wa-number-list">
          {numbers.map((item) => {
            const connected = item.status === "connected";
            const open = linking === item.id;
            const confirming = confirm?.id === item.id ? confirm.action : null;
            const name = item.phone ? (item.phone.startsWith("•") ? item.phone : `+${item.phone}`) : item.label || t("unnamed");
            const working = busy.endsWith(`:${item.id}`);
            return (
              <li key={item.id} data-testid={`wa-number-${item.id}`} data-kind={item.kind} data-default={item.isDefault ? "true" : "false"}
                className={`grid gap-2.5 rounded-xl border p-3 ${item.isDefault ? "border-(--lime-dark) bg-(--paper)" : "border-(--line) bg-(--paper)"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-(color:--ink)">{name}</strong>
                  <span className="inline-flex items-center gap-1 rounded-full bg-(--ash-150) px-2 py-0.5 text-[11px] font-bold text-(color:--ash-700)">
                    {item.kind === "business" ? <Building2 size={11} aria-hidden="true" /> : <UserRound size={11} aria-hidden="true" />} {t(`kind.${item.kind}`)}
                  </span>
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_STYLE[item.status]}`}>{t(`status.${item.status}`)}</span>
                  {item.isDefault && <span className="inline-flex items-center gap-1 rounded-full bg-(--lime) px-2 py-0.5 text-[11px] font-bold text-(color:--ash-950)"><Check size={11} aria-hidden="true" /> {t("default")}</span>}
                  {connected && <span className="ml-auto text-xs text-(color:--muted)">{t("sentMonth", { sent: item.sentThisMonth })}</span>}
                </div>

                {confirming ? (
                  <div className="gdrive-confirm" role="group" aria-label={t(confirming === "remove" ? "remove" : "disconnect")}>
                    <p>{t(confirming === "remove" ? "removeBody" : "disconnectBody")}</p>
                    <div>
                      <button type="button" className="gdrive-danger" disabled={busy !== ""} onClick={() => void act(item.id, confirming)}>
                        {working ? t("disconnecting") : t(confirming === "remove" ? "removeConfirm" : "disconnectConfirm")}
                      </button>
                      <button type="button" className="gdrive-secondary" disabled={busy !== ""} onClick={() => setConfirm(null)}>{t("cancel")}</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {item.usable && !item.isDefault && data?.persisted && (
                      <button type="button" className="gdrive-secondary inline-flex items-center gap-1.5" disabled={busy !== ""} onClick={() => void act(item.id, "default")} aria-label={`${t("makeDefault")}: ${name}`} data-testid={`wa-default-${item.id}`}>
                        {working && busy.startsWith("default") ? <LoaderCircle className="gdrive-spin" size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} {t("makeDefault")}
                      </button>
                    )}
                    {!item.usable && item.kind === "business" && <span className="text-xs text-(color:--muted)">{t("notUsable")}</span>}
                    {item.canManage && !connected && (
                      <button type="button" className="gdrive-primary" disabled={busy !== ""} aria-expanded={open} onClick={() => setLinking(open ? "" : item.id)} data-testid={`wa-link-${item.id}`}>
                        {open ? t("hideLink") : t("link")}
                      </button>
                    )}
                    {item.canManage && connected && (
                      <button type="button" className="gdrive-link gdrive-disconnect" disabled={busy !== ""} onClick={() => setConfirm({ id: item.id, action: "disconnect" })} aria-label={`${t("disconnect")}: ${name}`} data-testid={`wa-disconnect-${item.id}`}>
                        <Unplug size={14} aria-hidden="true" /> {t("disconnect")}
                      </button>
                    )}
                    {item.canManage && !connected && data?.persisted && (
                      <button type="button" className="gdrive-link gdrive-disconnect" disabled={busy !== ""} onClick={() => setConfirm({ id: item.id, action: "remove" })} aria-label={`${t("remove")}: ${name}`}>
                        <Trash2 size={14} aria-hidden="true" /> {t("remove")}
                      </button>
                    )}
                  </div>
                )}

                {open && item.canManage && !connected && <WhatsAppConnectCard compact numberId={item.id} canManage />}
              </li>
            );
          })}
        </ul>
      )}
      {data && numbers.length > 0 && <p className="gdrive-hint m-0">{t("defaultHint")}</p>}
    </section>
  );
}
