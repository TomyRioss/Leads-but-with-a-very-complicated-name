import { connection } from "next/server";
import { rateLimited } from "@/lib/server/rate-limit";
import { readTeamConversation } from "@/lib/server/teams/conversation-view";
import { json, withTeamManager } from "@/app/api/teams/_shared";

/** Lecturas de conversaciones: 60 por minuto por usuario. */
const READ_RATE = { max: 60, windowMs: 60_000 } as const;

// GET /api/teams/activity/<activityId>/conversation (owner y admin del negocio activo; vendedor 403; sin sesión 401)
//   <activityId> = fila "leadtita_message" de /api/teams/activity del mismo negocio (otro negocio 403, inexistente 404; el admin no lee las del dueño: 403)
//   → { conversation:{ id, title, archived, actor:{id,name,email,role}, messageCount, truncated, messages:[{role, content, redacted?, at, attachments, tools, generated}] } }
// Solo lectura. Hasta los 100 mensajes más recientes de turnos de ESTE negocio posteriores al ingreso del autor; adjuntos solo como metadatos.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  return withTeamManager(request, "team conversation", async (user, scope) => {
    if (rateLimited(`team-conversation:${user.id}`, READ_RATE.max, READ_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
    const result = await readTeamConversation(scope, id);
    return result.ok ? json({ conversation: result.value }) : json({ error: result.code }, result.status);
  });
}
