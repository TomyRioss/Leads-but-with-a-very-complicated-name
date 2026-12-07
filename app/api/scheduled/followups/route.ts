import { NextResponse } from "next/server";
import { createDueFollowups } from "@/lib/server/followups-run";
import { isWorkerRequest } from "@/lib/server/whatsapp";

export const maxDuration = 300;
// Margen para terminar la fila en curso (llamada de IA ~10 s) antes del límite de la ruta.
const BUDGET_MS = 240_000;

/** Lo llama el worker de WhatsApp cada ~10 minutos (mismo secreto que /api/scheduled/dispatch): crea los seguimientos que están por salir. */
export async function POST(request: Request) {
  if (!isWorkerRequest(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await createDueFollowups(Date.now() + BUDGET_MS));
  } catch (error) {
    console.error("Follow-ups run failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "followups_failed" }, { status: 500 });
  }
}
