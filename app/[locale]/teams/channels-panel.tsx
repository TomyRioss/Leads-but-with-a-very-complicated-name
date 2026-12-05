"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import type { IconType } from "react-icons";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import { CARD, FOCUS, requestJson } from "@/app/workspace/workspace-ui";
import { useTeamError } from "./team-ui";
import type { SellerChannels } from "./teams-types";

type Channel = keyof SellerChannels;
const CHANNELS: { key: Channel; Icon: IconType; color: string }[] = [{ key: "gmail", Icon: SiGmail, color: "#ea4335" }, { key: "whatsapp", Icon: SiWhatsapp, color: "var(--whatsapp)" }];

type Props = {
  value: SellerChannels;
  onChange: (next: SellerChannels) => void;
  onError: (message: string) => void;
};

/** Qué cuentas del negocio pueden usar los vendedores para enviar. Apagado: cada vendedor usa solo su propia cuenta. */
export function ChannelsPanel({ value, onChange, onError }: Props) {
  const t = useTranslations("Teams.channels");
  const errorMessage = useTeamError();
  const uid = useId();
  const [busy, setBusy] = useState<Channel | "">("");

  async function toggle(channel: Channel) {
    if (busy) return;
    const previous = value;
    const enabled = !previous[channel];
    onError("");
    onChange({ ...previous, [channel]: enabled }); // optimista
    setBusy(channel);
    const result = await requestJson<{ sellerChannels?: SellerChannels }>("/api/teams/channels", { method: "PATCH", body: JSON.stringify({ [channel]: enabled }) });
    setBusy("");
    if (!result.ok) { onChange(previous); onError(errorMessage(result.error, result.status)); return; }
    const saved = result.data.sellerChannels;
    if (saved) onChange({ gmail: saved.gmail === true, whatsapp: saved.whatsapp === true });
  }

  return (
    <section aria-labelledby={`${uid}-title`} className={CARD}>
      <h2 id={`${uid}-title`} className="text-lg font-bold tracking-tight">{t("title")}</h2>
      <p className="mt-1 text-sm text-(color:--muted)">{t("intro")}</p>
      <ul className="mt-4 divide-y divide-(color:--line)">
        {CHANNELS.map(({ key, Icon, color }) => {
          const on = value[key];
          const labelId = `${uid}-${key}-label`;
          const hintId = `${uid}-${key}-hint`;
          return (
            <li key={key} className="flex items-start gap-4 py-4 first:pt-0 last:pb-0">
              <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-(--ash-100)"><Icon size={18} color={color} aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p id={labelId} className="text-sm font-semibold text-(color:--ink)">{t(`${key}.label`)}</p>
                <p id={hintId} className="mt-0.5 text-sm text-(color:--muted)">{t(`${key}.hint`)}</p>
              </div>
              <button type="button" role="switch" aria-checked={on} aria-labelledby={labelId} aria-describedby={hintId} disabled={busy !== ""} onClick={() => void toggle(key)}
                className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS} ${on ? "border-(--lime-dark) bg-(--lime)" : "border-(color:--ash-300) bg-(--ash-150)"}`}>
                <span aria-hidden="true" className={`block size-5 rounded-full shadow-sm transition-transform motion-reduce:transition-none ${on ? "translate-x-6 bg-(--ash-950)" : "translate-x-1 bg-(--paper)"}`} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
