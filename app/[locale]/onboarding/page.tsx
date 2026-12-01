import { redirect } from "@/i18n/navigation";

// El onboarding de negocio se unificó en /explorar (ORQ-1-0216). La ruta queda solo para links viejos.
// Redirect depends on searchParams: blocking route, nothing to prerender.
export const instant = false;

const BUSINESS_ID = /^[a-z0-9]{1,40}$/i;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function OnboardingPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: SearchParams }) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const business = typeof query.business === "string" ? query.business : "";
  if (query.new === "1") redirect({ href: { pathname: "/negocios", query: { nuevo: "1" } }, locale });
  if (BUSINESS_ID.test(business)) redirect({ href: { pathname: "/propuestas", query: { business } }, locale });
  redirect({ href: "/negocios", locale });
}
