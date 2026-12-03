import { redirect } from "@/i18n/navigation";

/** /plantillas ahora es la pestaña "Plantillas de propuestas" de Mis campañas; el enlace viejo sigue andando. */
export default async function TemplatesRedirect({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: { pathname: "/campanas", query: { tab: "plantillas" } }, locale });
}
