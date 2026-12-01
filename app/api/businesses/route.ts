import { connection } from "next/server";
import { activateLatestBusiness, getActiveBusinessId, listBusinessesWithProfile } from "@/lib/server/workspace/active";
import { json, withUser } from "@/lib/server/workspace/http";

export async function GET(request: Request) {
  await connection();
  return withUser(request, "businesses list", async (user) => {
    // En serie: si se crea el negocio desde el perfil, el activo se lee después. Solo negocios vivos (los borrados son active = false).
    const businesses = await listBusinessesWithProfile(user.id);
    let activeId = await getActiveBusinessId(user.id);
    // El activo se borró (o nunca hubo): se activa el más reciente que quede; solo se escribe cuando hace falta.
    if (!activeId && businesses.length > 0) activeId = await activateLatestBusiness(user.id);
    return json({ businesses, activeId });
  });
}
