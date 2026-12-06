import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { BrandLogo } from "@/app/brand-logo";
import { LanguageSwitcher } from "@/app/language-switcher";
import { HeaderCta } from "./header-cta";
import { HeaderMenu } from "./header-menu";

type Current = "home" | "blog" | "pricing" | "other";

/** Header público compartido. Navbar: links a planes y blog (más idioma, tema y CTA). */
export async function LandingHeader({ current = "home" }: { current?: Current }) {
  const t = await getTranslations("Landing.nav");
  return (
    <header className="lp-header">
      <nav className="lp-header-inner lp-wrap" aria-label={t("aria")}>
        <BrandLogo />
        <ul className="lp-header-links">
          <li><Link href="/pricing" aria-current={current === "pricing" ? "page" : undefined}>{t("plans")}</Link></li>
          <li><Link href="/blog" aria-current={current === "blog" ? "page" : undefined}>{t("blog")}</Link></li>
        </ul>
        <div className="lp-header-actions">
          <LanguageSwitcher />
          <HeaderCta />
          <HeaderMenu current={current} />
        </div>
      </nav>
    </header>
  );
}
