"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Radio, CircleAlert } from "lucide-react";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import { GoogleFeatureConnectButton } from "@/app/google-drive-connect";
import { WhatsAppConnectCard } from "@/app/whatsapp-connect";
import { Popover } from "@/app/ui/popover";
import { PermissionControl } from "./chat-permissions";
import { useTeamAccess } from "@/app/team-access";
import { SellerAccounts, type AccountsPayload } from "./seller-accounts";

export type LeadtitaMode = "seller" | "generator" | "planner";
export type LeadtitaSalesChannel = "whatsapp" | "gmail" | null;

type WhatsAppStatus = { configured: boolean; status: "disconnected" | "connecting" | "qr" | "connected"; phone?: string | null };
type GoogleStatus = { configured: boolean; email?: string; features?: { gmail?: boolean } };
type Props = {
  /** Connection per channel: true/false when known, null while loading or when the channel isn't offered here. */
  onChannelsChange?: (channels: Record<"whatsapp" | "gmail", boolean | null>) => void;
};

/** Leadtita shortcuts ask the sales popover to open on a channel's connect step (detail: "whatsapp" | "gmail"). */
export const OPEN_CHANNEL_CONNECT_EVENT = "leadta:open-channel-connect";

export function ChannelsControl({ onChannelsChange }: Props) {
  const t = useTranslations("leadSuiteChat");
  const { canManageBusiness, isSeller } = useTeamAccess();
  const [open, setOpen] = useState<"sales" | null>(null);
  const [connectView, setConnectView] = useState<"whatsapp" | "gmail" | null>(null);
  const [waStatus, setWaStatus] = useState<WhatsAppStatus | null>(null);
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus | null>(null);
  // Vendedor: cuenta activa por canal (propia o del negocio); null para dueño / admin o mientras carga.
  const [accounts, setAccounts] = useState<AccountsPayload | null>(null);
  const [statusErrors, setStatusErrors] = useState({ whatsapp: false, gmail: false });
  // Bumped when the sales popover opens: status loads on mount (button warning) and refreshes on each open.
  const [statusReload, setStatusReload] = useState(0);
  // Inline "Disconnect?" confirmation per channel; Gmail drops the whole Google link (Drive too).
  const [disconnecting, setDisconnecting] = useState<"whatsapp" | "gmail" | null>(null);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState(false);
  const salesAnchor = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const [wa, google, own] = await Promise.allSettled([
        fetch("/api/integrations/whatsapp/status", { cache: "no-store" }).then(async (response) => {
          if (!response.ok) throw new Error("WhatsApp status unavailable");
          return await response.json() as WhatsAppStatus;
        }),
        fetch("/api/integrations/google/status", { cache: "no-store" }).then(async (response) => {
          if (!response.ok) throw new Error("Gmail status unavailable");
          return await response.json() as GoogleStatus;
        }),
        isSeller ? fetch("/api/integrations/accounts", { cache: "no-store" }).then(async (response) => {
          if (!response.ok) throw new Error("Accounts unavailable");
          return await response.json() as AccountsPayload;
        }) : Promise.resolve(null),
      ]);
      if (!active) return;
      if (own.status === "fulfilled") setAccounts(own.value);
      if (wa.status === "fulfilled") setWaStatus(wa.value);
      if (google.status === "fulfilled") setGoogleStatus(google.value);
      setStatusErrors({ whatsapp: wa.status === "rejected", gmail: google.status === "rejected" });
    };
    void load();
    const refresh = () => { void load(); };
    window.addEventListener("leadta:whatsapp-status", refresh);
    window.addEventListener("leadta:google-status", refresh);
    return () => {
      active = false;
      window.removeEventListener("leadta:whatsapp-status", refresh);
      window.removeEventListener("leadta:google-status", refresh);
    };
  }, [statusReload, isSeller]);

  // Un vendedor está "conectado" si tiene una cuenta usable (la suya o la del negocio habilitada), no según el negocio a secas.
  const waConnected = isSeller && accounts?.channels ? waStatus?.configured && accounts.channels.whatsapp.effective !== null : waStatus?.configured && waStatus.status === "connected";
  const gmailConnected = isSeller && accounts?.channels ? googleStatus?.configured && accounts.channels.email.effective !== null : googleStatus?.configured && Boolean(googleStatus.features?.gmail);
  const channelsMissing = (waStatus?.configured && !waConnected) || (googleStatus?.configured && !gmailConnected);
  const waReady = waStatus?.configured ? Boolean(waConnected) : null;
  const gmailReady = googleStatus?.configured ? Boolean(gmailConnected) : null;
  useEffect(() => { onChannelsChange?.({ whatsapp: waReady, gmail: gmailReady }); }, [waReady, gmailReady, onChannelsChange]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const channel = (event as CustomEvent<unknown>).detail;
      if (channel !== "whatsapp" && channel !== "gmail") return;
      setDisconnecting(null);
      setConnectView(channel);
      setOpen("sales");
    };
    window.addEventListener(OPEN_CHANNEL_CONNECT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CHANNEL_CONNECT_EVENT, onOpen);
  }, []);

  const openChannelConnect = (value: "whatsapp" | "gmail") => {
    setConnectView(value);
    setOpen("sales");
  };

  const disconnect = async (channel: "whatsapp" | "gmail") => {
    setDisconnectBusy(true);
    setDisconnectError(false);
    try {
      const response = await fetch(`/api/integrations/${channel === "whatsapp" ? "whatsapp" : "google"}/disconnect`, { method: "POST" });
      if (!response.ok) throw new Error("disconnect failed");
      setDisconnecting(null);
      // Same events the integration cards use: every status view (this one included) reloads.
      window.dispatchEvent(new Event(channel === "whatsapp" ? "leadta:whatsapp-status" : "leadta:google-status"));
    } catch {
      setDisconnectError(true);
    } finally {
      setDisconnectBusy(false);
    }
  };

  const disconnectRow = (channel: "whatsapp" | "gmail") => disconnecting === channel ? (
    <div className="ls-chat__sales-disconnect" role="group" aria-label={t(`salesDisconnectAsk.${channel}`)}>
      <span>{disconnectError ? t("salesDisconnectError") : t(`salesDisconnectAsk.${channel}`)}</span>
      <button type="button" className="ls-chat__sales-connect is-danger" disabled={disconnectBusy} onClick={() => void disconnect(channel)}>{t("salesDisconnectYes")}</button>
      <button type="button" className="ls-chat__sales-connect" disabled={disconnectBusy} onClick={() => { setDisconnecting(null); setDisconnectError(false); }}>{t("salesDisconnectNo")}</button>
    </div>
  ) : null;

  return (
      <div className="ls-chat__control-wrap">
        <button ref={salesAnchor} type="button" className={`ls-scheduled-button${open === "sales" ? " is-open" : ""}`} onClick={() => { setConnectView(null); setStatusErrors({ whatsapp: false, gmail: false }); if (open !== "sales") setStatusReload((value) => value + 1); setOpen((value) => value === "sales" ? null : "sales"); }} aria-haspopup="dialog" aria-expanded={open === "sales"}>
          <Radio aria-hidden="true" size={14} /><span>{t("salesLabel")}</span>{channelsMissing ? <><CircleAlert className="ls-chat__control-alert" size={14} aria-hidden="true" /><span className="ls-chat__sr">{t("salesMissing")}</span></> : null}
        </button>
        {open === "sales" && (
          <Popover open onClose={() => { setOpen(null); setConnectView(null); setDisconnecting(null); }} anchorRef={salesAnchor} role="dialog" placement="bottom-start" offset={10} initialFocus="none" dismissOnBlur={!connectView} className="ls-chat__sales-menu" aria-label={t("salesLabel")}>
            <div className="ls-chat__sales-head">
              <strong>{t("salesTitle")}</strong>
              <span>{t("salesHint")}</span>
            </div>
            {!(isSeller && accounts?.channels) ? (
            <div className="ls-chat__sales-options">
                <div className="ls-chat__sales-row">
                  <div className="ls-chat__sales-choice">
                    <SiWhatsapp size={18} aria-hidden="true" style={{ color: waConnected ? "var(--whatsapp)" : "var(--ash-500)" }} />
                    <span><strong>WhatsApp</strong><small>{statusErrors.whatsapp ? t("salesStatusError") : waConnected ? t("salesConnected") : waStatus ? t(!waStatus.configured ? "salesUnavailable" : waStatus.status === "connecting" || waStatus.status === "qr" ? "salesConnecting" : "salesDisconnected") : t("salesChecking")}</small></span>
                  </div>
                  {canManageBusiness && !waConnected && waStatus?.configured ? <button type="button" className="ls-chat__sales-connect" onClick={() => openChannelConnect("whatsapp")}>{t("salesConnect")}</button> : null}
                  {canManageBusiness && waConnected && disconnecting !== "whatsapp" ? <button type="button" className="ls-chat__sales-connect" onClick={() => { setDisconnecting("whatsapp"); setDisconnectError(false); }}>{t("salesDisconnect")}</button> : null}
                </div>
                {disconnectRow("whatsapp")}
                <div className="ls-chat__sales-row">
                  <div className="ls-chat__sales-choice">
                    <SiGmail size={17} aria-hidden="true" />
                    <span><strong>Gmail</strong><small>{statusErrors.gmail ? t("salesStatusError") : gmailConnected ? `${t("salesConnected")}${googleStatus?.email ? ` · ${googleStatus.email}` : ""}` : googleStatus ? t(googleStatus.configured ? "salesDisconnected" : "salesUnavailable") : t("salesChecking")}</small></span>
                  </div>
                  {canManageBusiness && !gmailConnected && googleStatus?.configured ? <button type="button" className="ls-chat__sales-connect" onClick={() => openChannelConnect("gmail")}>{t("salesConnect")}</button> : null}
                  {canManageBusiness && gmailConnected && disconnecting !== "gmail" ? <button type="button" className="ls-chat__sales-connect" onClick={() => { setDisconnecting("gmail"); setDisconnectError(false); }}>{t("salesDisconnect")}</button> : null}
                </div>
                {disconnectRow("gmail")}
            </div>
            ) : null}
            {isSeller && accounts ? <SellerAccounts accounts={accounts} businessLabels={{ whatsapp: waStatus?.status === "connected" ? waStatus.phone ?? "" : "", gmail: googleStatus?.features?.gmail ? googleStatus.email ?? "" : "" }} onChanged={() => setStatusReload((value) => value + 1)} /> : null}
            {connectView === "whatsapp" ? <div className="ls-chat__sales-connect-view"><WhatsAppConnectCard compact /></div> : null}
            {connectView === "gmail" ? <div className="ls-chat__sales-connect-view"><p>{t("salesGmailConnectHint")}</p><GoogleFeatureConnectButton feature="gmail" returnTo="/leadtita" className="gdrive-primary" /></div> : null}
          </Popover>
        )}
      </div>
  );
}

export function ChatControls({ onResumeTyping }: { onResumeTyping: () => void }) {
  return (
    <div className="ls-chat__controls">
      <PermissionControl onResumeTyping={onResumeTyping} />
    </div>
  );
}
