"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { getSession } from "@/lib/client/session";
import { mcpSignal } from "./marketplace/use-mcp-connections";

export type Grant = { id: string; clientName: string; scopes: string[]; createdAt: string; lastUsedAt: string | null };
export type AppsStatus = "loading" | "hidden" | "ready" | "error";

const GRANTS_URL = "/api/oauth/grants";
export const SCOPE_ORDER = ["read", "write", "credits", "send"] as const;

/** Apps conectadas por OAuth (claude.ai, ChatGPT…): carga con sesión y desconexión. La comparten /integraciones y /conectores. */
export function useConnectedApps() {
  const t = useTranslations("integrations.apps");
  const format = useFormatter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<AppsStatus>("loading");
  const [grants, setGrants] = useState<Grant[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");
    try {
      // Session and grants in parallel: signed-out users never see the card.
      const [session, response] = await Promise.all([getSession(), fetch(GRANTS_URL, { cache: "no-store", signal: mcpSignal() })]);
      if (!session.user || response.status === 401) return setStatus("hidden");
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json() as { items?: Grant[] };
      setGrants(Array.isArray(data.items) ? data.items : []);
      setStatus("ready");
    } catch {
      setError(t("loadError"));
      setStatus("error");
    }
  }, [t]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de las apps
  useEffect(() => { void load(); }, [load]);
  // Keyboard users land on the confirm action when the inline confirmation opens.
  useEffect(() => { if (confirmId) confirmRef.current?.focus(); }, [confirmId]);

  async function disconnect(grant: Grant) {
    setBusyId(grant.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch(GRANTS_URL, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: grant.id }), signal: mcpSignal() });
      if (!response.ok) throw new Error(String(response.status));
      setGrants((current) => current.filter((item) => item.id !== grant.id));
      setConfirmId("");
      setNotice(t("disconnected", { client: grant.clientName }));
      headingRef.current?.focus();
    } catch {
      setError(t("disconnectError"));
    } finally {
      setBusyId("");
    }
  }

  const formatDate = (value: string | null) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? format.dateTime(date, { dateStyle: "medium" }) : null;
  };

  return { t, status, grants, error, notice, confirmId, setConfirmId, busyId, headingRef, confirmRef, load, disconnect, formatDate };
}

/** URL del conector MCP de Leadta (origen del cliente) y estado de "copiar". Solo usar después de la carga en el cliente. */
export function useCopyConnectorUrl() {
  const [copy, setCopy] = useState<"" | "copied" | "error">("");
  const url = `${window.location.origin}/api/mcp`;

  useEffect(() => {
    if (copy !== "copied") return;
    const timer = window.setTimeout(() => setCopy(""), 2000);
    return () => window.clearTimeout(timer);
  }, [copy]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch {
      setCopy("error");
    }
  }
  return { url, copy, copyUrl };
}
