import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { buildActivityRecord, type ActivityActor, type ActivityOptions, type TeamAction } from "@/lib/teams";

export type ActivityPost = (record: Record<string, unknown>) => Promise<unknown>;

const defaultPost: ActivityPost = (record) => pocketBaseFetch("/api/collections/team_activity/records", { method: "POST", body: JSON.stringify(record) });

/** Logger con la escritura inyectada (el selfcheck la reemplaza). Fire-and-forget: nunca bloquea ni rompe el request, solo console.error. */
export function createActivityLogger(post: ActivityPost) {
  return (scope: ActivityActor, action: TeamAction, options: ActivityOptions = {}): void => {
    try {
      const record = buildActivityRecord(scope, action, options);
      if (!record) return;
      post(record).catch((error) => console.error("Leadta team activity failed:", error instanceof Error ? error.message : "unknown error"));
    } catch (error) {
      console.error("Leadta team activity failed:", error instanceof Error ? error.message : "unknown error");
    }
  };
}

/** Registra la actividad de cualquier actor (también del dueño) en el negocio del scope. */
export const logTeamActivity = createActivityLogger(defaultPost);
