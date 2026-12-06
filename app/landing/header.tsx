import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { BrandLogo } from "@/app/brand-logo";
import { LanguageSwitcher } from "@/app/language-switcher";
import { HeaderCta } from "./header-cta";
import { HeaderMenu } from "./header-menu";

type Current = "home" | "blog" | "pricing" | "other";

/** Header público compartido. Navbar: link a planes (más idioma, tema y CTA). */
export async function LandingHeader({ current = "home" }: { current?: Current }) {
  const t = await getTranslations("Landing.nav");
  return (
    <header className="lp-header">
      <nav className="lp-header-inner lp-wrap max-[640px]:gap-2! max-[640px]:pl-3.5!" aria-label={t("aria")}>
        <BrandLogo />
        <ul className="lp-header-links">
          <li><Link href="/pricing" aria-current={current === "pricing" ? "page" : undefined}>{t("plans")}</Link></li>
        </ul>
        <div className="lp-header-actions max-[640px]:gap-1.5! max-[640px]:[&_.language-switcher]:gap-1.5! max-[640px]:[&_.language-trigger:not(.theme-toggle)]:px-2.5! max-[640px]:[&_.language-chevron]:hidden! max-[390px]:[&_.language-code]:hidden!">
          <LanguageSwitcher />
          <HeaderCta />
          <HeaderMenu current={current} />
        </div>
      </nav>
    </header>
  );
}
