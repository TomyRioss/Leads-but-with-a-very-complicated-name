"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Lightbulb, X } from "lucide-react";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import { useModalDialog } from "@/app/ui/use-modal-dialog";
import "@/app/modal-dialog.css";

const WHATSAPP_TIPS = ["limit", "spacing", "personalize", "warmup", "reports"] as const;
const GMAIL_TIPS = ["limit", "personalize", "question", "replies", "spread"] as const;

/** Text link next to "Canales": opens a modal with WhatsApp and Gmail sending recommendations. */
export function SendRecommendations() {
  const t = useTranslations("leadSuiteChat.recommendations");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-testid="send-recommendations"
        className="cursor-pointer self-center rounded-sm bg-transparent px-0.5 py-1 font-[inherit] text-xs font-medium text-(color:--muted) underline decoration-(--ash-400) decoration-1 underline-offset-4 opacity-70 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950)"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        {t("link")}
      </button>
      {open ? <RecommendationsDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function RecommendationsDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("leadSuiteChat.recommendations");
  const titleId = useId();
  const ref = useModalDialog(onClose);
  const sections = [
    { key: "whatsapp", Icon: SiWhatsapp, tips: WHATSAPP_TIPS },
    { key: "gmail", Icon: SiGmail, tips: GMAIL_TIPS },
  ] as const;
  return (
    <dialog ref={ref} className="modal-dialog" style={{ width: "min(560px, calc(100vw - 32px))" }} aria-labelledby={titleId} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal-body">
        <header className="modal-head">
          <span className="modal-icon" aria-hidden="true"><Lightbulb size={20} /></span>
          <h2 id={titleId}>{t("title")}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t("close")}><X size={18} aria-hidden="true" /></button>
        </header>
        <p className="modal-intro">{t("intro")}</p>
        {sections.map(({ key, Icon, tips }) => (
          <section key={key} aria-labelledby={`${titleId}-${key}`} data-testid={`recommendations-${key}`} className="grid gap-2 rounded-xl border border-(--line) bg-(--ash-50) p-3.5">
            <h3 id={`${titleId}-${key}`} className="m-0 flex items-center gap-2 text-sm font-semibold text-(color:--ink)">
              <Icon aria-hidden="true" size={16} />{t(`${key}.title`)}
            </h3>
            <ul className="m-0 grid list-none gap-1.5 p-0">
              {tips.map((tip) => (
                <li key={tip} className="relative pl-4 text-[13px] leading-snug text-(color:--ash-800) before:absolute before:top-[0.45em] before:left-0.5 before:size-1.5 before:rounded-full before:bg-(--lime-dark) before:content-['']">{t(`${key}.${tip}`)}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </dialog>
  );
}
