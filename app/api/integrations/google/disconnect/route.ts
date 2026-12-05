import { deleteConnection, deletePersonalConnection } from "@/lib/server/google-connections";
import { supportBlocked } from "@/lib/server/support-mode";
import { guardActive } from "@/lib/server/teams/guard";
import { json, requireUser, sameOrigin } from "../_shared";

export async function POST(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
  const user = await requireUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);
  try {
    // ?account=own: cada usuario desconecta su propia cuenta (nunca la del negocio).
    if (new URL(request.url).searchParams.get("account") === "own") {
      await deletePersonalConnection(user.id);
      return json({ ok: true });
    }
    // Desconectar la conexión del negocio: solo owner y admin; la fila es del dueño.
    const grant = await guardActive(user.id, "integrations_manage");
    if (!grant.ok) return json({ error: grant.code }, grant.status);
    await deleteConnection(grant.scope.userId, grant.scope.businessId);
    return json({ ok: true });
  } catch (error) {
    console.error("Google Drive disconnect failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "disconnect_failed" }, 503);
  }
}
