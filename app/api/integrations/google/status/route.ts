import { getConnection, getPersonalConnection, grantedFeatures } from "@/lib/server/google-connections";
import { guardActive } from "@/lib/server/teams/guard";
import { isConfigured, json, requireUser } from "../_shared";

export async function GET(request: Request) {
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isConfigured()) return json({ configured: false, connected: false, email: "", files: [], features: { drive: false, gmail: false } });
  try {
    // ?account=own: la conexión propia del usuario (la de un vendedor); si no, la del negocio activo, que es del dueño y ve cualquier miembro.
    const own = new URL(request.url).searchParams.get("account") === "own";
    const grant = own ? null : await guardActive(user.id);
    const connection = own ? await getPersonalConnection(user.id) : grant?.ok ? await getConnection(grant.scope.userId, grant.scope.businessId) : null;
    const granted = grantedFeatures(connection?.scopes);
    return json({
      configured: true,
      connected: Boolean(connection),
      email: connection?.googleEmail ?? "",
      files: connection?.files ?? [],
      // Cada permiso se concede por separado: Drive (drive.file) y Gmail (gmail.send).
      features: { drive: granted.includes("drive"), gmail: granted.includes("gmail") },
    });
  } catch (error) {
    console.error("Google Drive status failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "status_failed" }, 503);
  }
}
