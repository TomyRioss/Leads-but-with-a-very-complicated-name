import "server-only";
import { getCurrentUser } from "@/lib/server/auth";

/**
 * True si el pedido trae una sesión válida (la cookie se verifica contra la cuenta, no solo se mira que exista).
 * Sin sesión, cuenta caída o prueba vencida cuenta como visitante: las rutas de /explorar le ocultan los datos de los negocios.
 */
export async function hasSession(request: Request): Promise<boolean> {
  try {
    return Boolean(await getCurrentUser(request));
  } catch {
    return false;
  }
}
