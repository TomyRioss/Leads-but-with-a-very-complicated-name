import { redirect } from "@/i18n/navigation";

// Redirect depends on searchParams: blocking route, nothing to prerender.
export const instant = false;

const BATCH_ID =/^[a-zA-Z0-9]{15}$/;

/** /historial moved to Lead Suite > Leads > Lotes; keeps the locale and a valid ?batch= id. */
export default async function HistoryRedirect({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const batch = typeof query.batch === "string" && BATCH_ID.test(query.batch) ? query.batch : null;
  redirect({ href: `/lead-suite?tab=leads&view=lotes${batch ? `&batch=${batch}` : ""}`, locale });
}
