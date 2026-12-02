import { getTranslations } from "next-intl/server";
import { HowVideoPlayer } from "@/app/landing/how-video-player";

export async function HowVideo() {
  const t = await getTranslations("Landing.howVideo");
  return (
    <section className="lp-section lp-wrap" id="how-video" aria-labelledby="lp-how-video-title">
      <div className="grid items-center justify-items-center gap-10 text-center lg:grid-cols-2 lg:justify-items-stretch lg:gap-16 lg:text-left">
        <div className="grid gap-4 lg:justify-self-end lg:pr-4">
          <h2 id="lp-how-video-title" className="text-(color:--lime-dark)">{t("title")}</h2>
          <p className="lp-lead max-w-[34ch] text-balance lg:max-w-[38ch]">{t("description")}</p>
        </div>
        <HowVideoPlayer label={t("videoLabel")} />
      </div>
    </section>
  );
}
