"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Building2, CircleAlert, Eye, EyeOff, HandHelping, UserRound } from "lucide-react";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import { GoogleFeatureConnectButton } from "@/app/google-drive-connect";
import { maskPhone, WhatsAppConnectCard } from "@/app/whatsapp-connect";
import type { ShareLevel } from "@/lib/whatsapp-share";

// Cuenta de envío de un vendedor en el popover "Canales": cuenta propia (la suya) o la del negocio (solo si el dueño la habilitó y está conectada).
// El servidor valida cada envío; esto solo guarda la elección y muestra el estado.

export type ChannelAccountsState = { role: string | null; businessEnabled: boolean; businessConnected: boolean; ownConnected: boolean; selection: "own" | "business" | null; effective: "own" | "business" | null };
export type AccountsPayload = { businessId: string; role: string | null; channels: { email: ChannelAccountsState; whatsapp: ChannelAccountsState } | null };
/** Número / Gmail de la cuenta del negocio activo (los status del negocio que ya carga el popover); "" si no se conoce. */
export type BusinessLabels = { whatsapp: string; gmail: string };

type Channel = "whatsapp" | "gmail";
const API_CHANNEL = { whatsapp: "whatsapp", gmail: "email" } as const;
const OPTION = "inline-flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--lime-dark)";

export function SellerAccounts({ accounts, businessLabels, onChanged }: { accounts: AccountsPayload; businessLabels?: BusinessLabels; onChanged: () => void }) {
  const t = useTranslations("leadSuiteChat.sellerAccounts");
  const channels = accounts.channels;
  if (!channels) return null;
  return (
    <div className="mt-3 grid gap-2 border-t border-(color:--line) pt-3" data-testid="seller-accounts">
      <div className="grid gap-0.5 px-0.5">
        <strong className="text-[13px] text-(color:--ink)">{t("title")}</strong>
        <span className="text-[12px] text-(color:--ash-600)">{t("hint")}</span>
      </div>
      <ChannelAccount channel="whatsapp" state={channels.whatsapp} businessLabel={businessLabels?.whatsapp ?? ""} onChanged={onChanged} />
      <ChannelAccount channel="gmail" state={channels.email} businessLabel={businessLabels?.gmail ?? ""} onChanged={onChanged} />
    </div>
  );
}

function ChannelAccount({ channel, state, businessLabel, onChanged }: { channel: Channel; state: ChannelAccountsState; businessLabel: string; onChanged: () => void }) {
  const t = useTranslations("leadSuiteChat.sellerAccounts");
  const [ownLabel, setOwnLabel] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const Icon = channel === "whatsapp" ? SiWhatsapp : SiGmail;
  const name = channel === "whatsapp" ? "WhatsApp" : "Gmail";
  // La cuenta del negocio solo se ofrece si el dueño la habilitó y está conectada.
  const businessOffered = state.businessEnabled && state.businessConnected;
  const active = state.effective ?? (state.selection === "business" && businessOffered ? "business" : "own");

  // Etiqueta de la cuenta propia (mail de Google); WhatsApp no muestra el número.
  useEffect(() => {
    if (channel !== "gmail" || !state.ownConnected) return;
    let live = true;
    fetch("/api/integrations/google/status?account=own", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() as Promise<{ email?: string }> : null))
      .then((data) => { if (live) setOwnLabel(data?.email ?? ""); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [channel, state.ownConnected]);

  useEffect(() => {
    const event = channel === "whatsapp" ? "leadta:whatsapp-status" : "leadta:google-status";
    window.addEventListener(event, onChanged);
    return () => window.removeEventListener(event, onChanged);
  }, [channel, onChanged]);

  const choose = useCallback(async (account: "own" | "business") => {
    // Sin `disabled` mientras guarda: un botón deshabilitado pierde el foco y el popover se cierra al perderlo.
    if (busy || (account === active && state.selection === account)) return;
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/accounts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel: API_CHANNEL[channel], account }) });
      if (!response.ok) throw new Error("select failed");
      onChanged();
    } catch {
      setError(t("saveError"));
    } finally {
      setBusy(false);
    }
  }, [active, busy, channel, onChanged, state.selection, t]);

  const disconnect = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/integrations/${channel === "whatsapp" ? "whatsapp" : "google"}/disconnect?account=own`, { method: "POST" });
      if (!response.ok) throw new Error("disconnect failed");
      setConfirming(false);
      onChanged();
    } catch {
      setError(t("disconnectError"));
    } finally {
      setBusy(false);
    }
  };

  const groupId = `seller-account-${channel}`;
  return (
    <section className="grid gap-2 rounded-[10px] border border-(color:--line) bg-(--ash-50) p-2.5" aria-labelledby={groupId}>
      <div className="flex items-center gap-2">
        <Icon size={16} aria-hidden="true" className={channel === "whatsapp" && state.effective !== null ? "text-(--whatsapp)" : "text-(--ash-700)"} />
        <strong id={groupId} className="text-[13px] text-(color:--ink)">{name}</strong>
        {state.effective === null ? <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-(color:--ash-700)"><CircleAlert size={13} aria-hidden="true" />{t("noAccount")}</span> : null}
      </div>

      <div role="radiogroup" aria-label={t("activeAccount", { channel: name })} className="flex gap-1 rounded-lg bg-(--ash-150) p-0.5">
        <button type="button" role="radio" aria-checked={active === "own"} aria-busy={busy} onClick={() => void choose("own")} className={`${OPTION} ${active === "own" ? "bg-(--lime) text-(color:--ink)" : "text-(color:--ash-700) hover:bg-(--ash-100)"}`}>
          <UserRound size={13} aria-hidden="true" />{t("own")}
        </button>
        {businessOffered ? (
          <button type="button" role="radio" aria-checked={active === "business"} aria-busy={busy} onClick={() => void choose("business")} className={`${OPTION} ${active === "business" ? "bg-(--lime) text-(color:--ink)" : "text-(color:--ash-700) hover:bg-(--ash-100)"}`}>
            <Building2 size={13} aria-hidden="true" />{t("business")}
          </button>
        ) : null}
      </div>
      {!businessOffered ? <p className="text-[11px] leading-snug text-(color:--ash-600)">{t(state.businessEnabled ? "businessNotConnected" : "businessNotEnabled")}</p> : null}
      {/* Estado de la cuenta del negocio (número enmascarado / Gmail): sin esto el vendedor solo veía el de su cuenta propia. */}
      {businessOffered ? (
        <p className="flex min-w-0 items-center gap-1.5 px-0.5 text-[12px] text-(color:--ash-700)" data-testid={`seller-business-${channel}`}>
          <Building2 size={13} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 truncate">{t("businessConnected")}{businessLabel ? ` · ${channel === "whatsapp" ? maskPhone(businessLabel) : businessLabel}` : ""}</span>
        </p>
      ) : null}

      <div className="flex min-h-8 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[12px] text-(color:--ash-700)">
          {state.ownConnected ? `${t("ownConnected")}${ownLabel && channel === "gmail" ? ` · ${ownLabel}` : ""}` : t("ownDisconnected")}
        </span>
        {state.ownConnected && !confirming ? <button type="button" className="ls-chat__sales-connect" disabled={busy} onClick={() => { setConfirming(true); setError(""); }}>{t("disconnect")}</button> : null}
        {!state.ownConnected && channel === "gmail" ? <GoogleFeatureConnectButton feature="gmail" returnTo="/leadtita" account="own" className="ls-chat__sales-connect" /> : null}
        {!state.ownConnected && channel === "whatsapp" ? <button type="button" className="ls-chat__sales-connect" aria-expanded={connecting} onClick={() => setConnecting((value) => !value)}>{t("connect")}</button> : null}
      </div>
      {confirming ? (
        <div className="ls-chat__sales-disconnect" role="group" aria-label={t("disconnectAsk", { channel: name })}>
          <span>{t("disconnectAsk", { channel: name })}</span>
          <button type="button" className="ls-chat__sales-connect is-danger" aria-busy={busy} onClick={() => { if (!busy) void disconnect(); }}>{t("disconnectYes")}</button>
          <button type="button" className="ls-chat__sales-connect" disabled={busy} onClick={() => setConfirming(false)}>{t("disconnectNo")}</button>
        </div>
      ) : null}
      {channel === "whatsapp" && connecting && !state.ownConnected ? <WhatsAppConnectCard compact account="own" /> : null}
      {channel === "whatsapp" && state.ownConnected ? <WhatsAppShare /> : null}
      {error ? <p className="text-[11px] text-(color:--ash-800)" role="alert">{error}</p> : null}
    </section>
  );
}

const SHARE_OPTIONS = [
  { level: "none", Icon: EyeOff },
  { level: "chats", Icon: Eye },
  { level: "manage", Icon: HandHelping },
] as const satisfies readonly { level: ShareLevel; Icon: unknown }[];

/**
 * Qué comparte el vendedor de SU WhatsApp con dueño y administradores: nada (default), los chats (solo lectura) o la administración (leer y responder).
 * Solo el vendedor lo cambia; el servidor lo impone y lo lee fresco en cada acceso, así que volver a "No compartir" corta el acceso al instante.
 */
function WhatsAppShare() {
  const t = useTranslations("leadSuiteChat.sellerAccounts.share");
  const [level, setLevel] = useState<ShareLevel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/integrations/whatsapp/share", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() as Promise<{ level?: ShareLevel }> : null))
      .then((data) => { if (live) setLevel(data?.level ?? "none"); })
      .catch(() => { if (live) setLevel("none"); });
    return () => { live = false; };
  }, []);

  const choose = async (next: ShareLevel) => {
    // Sin `disabled` mientras guarda: un botón deshabilitado pierde el foco y el popover se cierra al perderlo.
    if (busy || next === level) return;
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/whatsapp/share", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ level: next }) });
      if (!response.ok) throw new Error("share failed");
      setLevel(next);
    } catch {
      setError(t("saveError"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-1.5 border-t border-(color:--line) pt-2" data-testid="whatsapp-share">
      <strong id="whatsapp-share-title" className="text-[12px] text-(color:--ink)">{t("title")}</strong>
      <div role="radiogroup" aria-labelledby="whatsapp-share-title" className="grid gap-1">
        {SHARE_OPTIONS.map(({ level: option, Icon }) => {
          const checked = level === option;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-busy={busy}
              data-level={option}
              onClick={() => void choose(option)}
              className={`flex min-h-9 items-start gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--lime-dark) ${checked ? "bg-(--lime) text-(color:--ink)" : "bg-(--ash-150) text-(color:--ash-700) hover:bg-(--ash-100)"}`}
            >
              <Icon size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="grid min-w-0 gap-0.5">
                <span className="text-[12px] font-semibold">{t(`${option}.label`)}</span>
                <span className="text-[11px] leading-snug">{t(`${option}.hint`)}</span>
              </span>
            </button>
          );
        })}
      </div>
      {error ? <p className="text-[11px] text-(color:--ash-800)" role="alert">{error}</p> : null}
    </div>
  );
}
