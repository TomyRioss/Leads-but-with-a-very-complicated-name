import { connection } from "next/server";
import { activateLatestBusiness, getActiveBusinessId, listBusinessesWithProfile } from "@/lib/server/workspace/active";
import { listBusinesses } from "@/lib/server/workspace/repository";
import { getBusinessQuota } from "@/lib/server/workspace/business-limit";
import { json, withUser } from "@/lib/server/workspace/http";

export async function GET(request: Request) {
  await connection();
  return withUser(request, "businesses list", async (user) => {
    // En serie: si se crea el negocio desde el perfil, el activo se lee después. Solo negocios vivos (los borrados son active = false).
    // Las cuentas member no tienen negocios propios: nunca se crea uno desde el perfil comercial.
    const businesses = user.kind === "member" ? await listBusinesses(user.id) : await listBusinessesWithProfile(user.id);
    let activeId = await getActiveBusinessId(user.id);
    // El activo se borró (o nunca hubo): se activa el más reciente que quede; solo se escribe cuando hace falta.
    if (!activeId && businesses.length > 0) activeId = await activateLatestBusiness(user.id);
    // Tope de negocios del plan; si falla, no se bloquea la lista (el servidor igual lo impone al crear).
    const quota = user.kind === "member" ? null : await getBusinessQuota(user.id).catch(() => null);
    return json({ businesses, activeId, businessLimit: quota?.limit ?? null, canCreateBusiness: quota?.canCreate ?? true, hasPaidPlan: quota?.hasPaidPlan ?? true });
  });
}
