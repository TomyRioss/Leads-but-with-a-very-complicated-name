"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { IconType } from "react-icons";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import { LoaderCircle } from "lucide-react";
import { LIMIT_CHANNELS, SEND_CAP_MAX, type LimitChannel } from "@/lib/send-caps";
import { CARD, PRIMARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { Avatar, FIELD, FIELD_LABEL, useFormatters, useTeamError } from "./team-ui";

type Caps = { daily: number; monthly: number };
type Usage = { today: number; month: number };
type Seller = { id: string; name: string; email: string; caps: Record<LimitChannel, Caps>; usage: Record<LimitChannel, Usage> };
type Overview = { accounts: Record<LimitChannel, { dailyCap: number; sentToday: number }>; sellers: Seller[] };

const CHANNELS: { key: LimitChannel; Icon: IconType; color: string }[] = [{ key: "gmail", Icon: SiGmail, color: "#ea4335" }, { key: "whatsapp", Icon: SiWhatsapp, color: "var(--whatsapp)" }];

/** Texto del campo → tope entero 0..máximo (vacío = 0 = sin tope); null si no es un número válido. */
function toCap(text: string): number | null {
  if (!text.trim()) return 0;
  const value = Number(text);
  return Number.isInteger(value) && value >= 0 && value <= SEND_CAP_MAX ? value : null;
}
const show = (value: number) => (value > 0 ? String(value) : "");

function CapField({ id, label, value, onChange, disabled }: { id: string; label: string; value: string; onChange: (next: string) => void; disabled: boolean }) {
  const t = useTranslations("Teams.sendLimits");
  const valid = toCap(value) !== null;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <input id={id} type="number" inputMode="numeric" min={0} max={SEND_CAP_MAX} step={1} value={value} placeholder={t("noCap")} aria-invalid={!valid} disabled={disabled} className={`${FIELD} mt-1.5`} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function SaveButton({ dirty, valid, busy }: { dirty: boolean; valid: boolean; busy: boolean }) {
  const t = useTranslations("Teams.sendLimits");
  if (!dirty) return null;
  return (
    <button type="submit" disabled={busy || !valid} className={`${PRIMARY_BUTTON} shrink-0`}>
      {busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-label={t("saving")} /> : t("save")}
    </button>
  );
}

function AccountRow({ channel, Icon, color, value, sentToday, onSaved, onError }: { channel: LimitChannel; Icon: IconType; color: string; value: number; sentToday: number; onSaved: (next: number) => void; onError: (message: string) => void }) {
  const t = useTranslations("Teams.sendLimits");
  const errorMessage = useTeamError();
  const format = useFormatters();
  const uid = useId();
  const [text, setText] = useState(show(value));
  const [busy, setBusy] = useState(false);
  const cap = toCap(text);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (cap === null || cap === value) return;
    setBusy(true);
    onError("");
    const result = await requestJson<unknown>("/api/teams/send-limits", { method: "PATCH", body: JSON.stringify({ account: { [channel]: cap } }) });
    setBusy(false);
    if (!result.ok) { onError(errorMessage(result.error, result.status)); setText(show(value)); return; }
    onSaved(cap);
  }
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <form onSubmit={(event) => void submit(event)} className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <span className="mb-1 grid size-9 shrink-0 place-items-center rounded-lg bg-(--ash-100)"><Icon size={18} color={color} aria-hidden="true" /></span>
        <div className="min-w-40 flex-1">
          <p className="text-sm font-semibold text-(color:--ink)">{t(`${channel}.label`)}</p>
          <p className="mt-0.5 text-sm text-(color:--muted)">{t("sentToday", { count: format.number(sentToday) })}</p>
        </div>
        <div className="w-full max-w-44 sm:w-44"><CapField id={`${uid}-cap`} label={t("dailyCap")} value={text} onChange={setText} disabled={busy} /></div>
        <SaveButton dirty={cap !== value} valid={cap !== null} busy={busy} />
      </form>
    </li>
  );
}

function SellerRow({ seller, onSaved, onError }: { seller: Seller; onSaved: (caps: Record<LimitChannel, Caps>) => void; onError: (message: string) => void }) {
  const t = useTranslations("Teams.sendLimits");
  const errorMessage = useTeamError();
  const format = useFormatters();
  const uid = useId();
  const [text, setText] = useState<Record<LimitChannel, { daily: string; monthly: string }>>({
    gmail: { daily: show(seller.caps.gmail.daily), monthly: show(seller.caps.gmail.monthly) },
    whatsapp: { daily: show(seller.caps.whatsapp.daily), monthly: show(seller.caps.whatsapp.monthly) },
  });
  const [busy, setBusy] = useState(false);
  const parsed = { gmail: { daily: toCap(text.gmail.daily), monthly: toCap(text.gmail.monthly) }, whatsapp: { daily: toCap(text.whatsapp.daily), monthly: toCap(text.whatsapp.monthly) } };
  const valid = LIMIT_CHANNELS.every((channel) => parsed[channel].daily !== null && parsed[channel].monthly !== null);
  const dirty = LIMIT_CHANNELS.some((channel) => parsed[channel].daily !== seller.caps[channel].daily || parsed[channel].monthly !== seller.caps[channel].monthly);
  const name = seller.name || seller.email;
  const set = (channel: LimitChannel, period: "daily" | "monthly") => (next: string) => setText((current) => ({ ...current, [channel]: { ...current[channel], [period]: next } }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !dirty) return;
    const caps = { gmail: { daily: parsed.gmail.daily as number, monthly: parsed.gmail.monthly as number }, whatsapp: { daily: parsed.whatsapp.daily as number, monthly: parsed.whatsapp.monthly as number } };
    setBusy(true);
    onError("");
    const result = await requestJson<unknown>("/api/teams/send-limits", { method: "PATCH", body: JSON.stringify({ member: { id: seller.id, ...caps } }) });
    setBusy(false);
    if (!result.ok) { onError(errorMessage(result.error, result.status)); return; }
    onSaved(caps);
  }

  return (
    <li className="py-5 first:pt-0 last:pb-0" aria-label={name}>
      <form onSubmit={(event) => void submit(event)} className="grid gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={name} />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-(color:--ink)">{name}</p>
            <p className="truncate text-xs text-(color:--muted)">{seller.email}</p>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {CHANNELS.map(({ key, Icon, color }) => (
            <fieldset key={key} className="min-w-0 rounded-lg border border-(color:--line) p-3">
              <legend className="flex items-center gap-2 px-1 text-sm font-semibold text-(color:--ink)"><Icon size={15} color={color} aria-hidden="true" />{t(`${key}.short`)}</legend>
              <div className="grid grid-cols-2 gap-3">
                <CapField id={`${uid}-${key}-d`} label={t("daily")} value={text[key].daily} onChange={set(key, "daily")} disabled={busy} />
                <CapField id={`${uid}-${key}-m`} label={t("monthly")} value={text[key].monthly} onChange={set(key, "monthly")} disabled={busy} />
              </div>
              <p className="mt-2 text-xs text-(color:--muted)">{t("used", { today: format.number(seller.usage[key].today), month: format.number(seller.usage[key].month) })}</p>
            </fieldset>
          ))}
        </div>
        <div className="flex justify-end"><SaveButton dirty={dirty} valid={valid} busy={busy} /></div>
      </form>
    </li>
  );
}

/** Topes de envío del negocio (solo el dueño). Opcionales: vacío o 0 = sin tope; el cupo mensual del plan siempre manda. */
export function SendLimitsPanel({ onError }: { onError: (message: string) => void }) {
  const t = useTranslations("Teams.sendLimits");
  const errorMessage = useTeamError();
  const uid = useId();
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    let alive = true;
    void requestJson<Overview>("/api/teams/send-limits").then((result) => {
      if (!alive) return;
      if (result.ok && result.data?.accounts && Array.isArray(result.data.sellers)) setData(result.data);
      else setFailed(errorMessage(result.ok ? "" : result.error, result.ok ? 0 : result.status));
    });
    return () => { alive = false; };
  }, [errorMessage]);

  const patchAccount = (channel: LimitChannel, dailyCap: number) => setData((current) => (current ? { ...current, accounts: { ...current.accounts, [channel]: { ...current.accounts[channel], dailyCap } } } : current));
  const patchSeller = (id: string, caps: Record<LimitChannel, Caps>) => setData((current) => (current ? { ...current, sellers: current.sellers.map((seller) => (seller.id === id ? { ...seller, caps } : seller)) } : current));

  return (
    <section aria-labelledby={`${uid}-title`} className={CARD}>
      <h2 id={`${uid}-title`} className="text-lg font-bold tracking-tight">{t("title")}</h2>
      <p className="mt-1 text-sm text-(color:--muted)">{t("intro")}</p>
      {failed ? <p role="alert" className="mt-4 text-sm text-[#8a1c12]">{failed}</p> : null}
      {!data && !failed ? <p role="status" className="mt-4 text-sm text-(color:--muted)">{t("loading")}</p> : null}
      {data ? (
        <>
          <h3 className="mt-5 text-sm font-bold">{t("accountsTitle")}</h3>
          <p className="mt-0.5 text-sm text-(color:--muted)">{t("accountsHint")}</p>
          <ul className="mt-3 divide-y divide-(color:--line)">
            {CHANNELS.map(({ key, Icon, color }) => (
              <AccountRow key={`${key}-${data.accounts[key].dailyCap}`} channel={key} Icon={Icon} color={color} value={data.accounts[key].dailyCap} sentToday={data.accounts[key].sentToday} onSaved={(next) => patchAccount(key, next)} onError={onError} />
            ))}
          </ul>
          <h3 className="mt-6 text-sm font-bold">{t("sellersTitle")}</h3>
          <p className="mt-0.5 text-sm text-(color:--muted)">{t("sellersHint")}</p>
          {data.sellers.length ? (
            <ul className="mt-3 divide-y divide-(color:--line)">
              {data.sellers.map((seller) => (
                <SellerRow key={`${seller.id}-${JSON.stringify(seller.caps)}`} seller={seller} onSaved={(caps) => patchSeller(seller.id, caps)} onError={onError} />
              ))}
            </ul>
          ) : <p className="mt-3 rounded-xl border border-dashed border-(color:--ash-300) bg-(--ash-50) p-4 text-sm text-(color:--muted)">{t("sellersEmpty")}</p>}
        </>
      ) : null}
    </section>
  );
}
