import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/server/cron-auth";
import { runContactsAutoUpdate } from "@/lib/server/contacts-auto-update";

export const maxDuration = 300;

// Margen para terminar el lote en curso (estados del worker + clasificación 12 s) antes del límite de 300 s.
const budgetMs = 240_000;

/** Vercel Cron, todos los días 11:00 UTC (08:00 ART): revisa los contactados de WhatsApp de quien activó "Actualización Automática". */
export async function GET(request: Request) {
  if (!isCronRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    return NextResponse.json(await runContactsAutoUpdate(started, started + budgetMs));
  } catch (error) {
    console.error("[contacts-auto-update]", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Auto update run failed" }, { status: 500 });
  }
}
