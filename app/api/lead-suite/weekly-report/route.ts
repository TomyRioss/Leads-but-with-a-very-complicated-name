import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/server/cron-auth";
import { runWeeklyReports } from "@/lib/server/lead-suite-report";

export const maxDuration = 300;

// Margen para terminar el lote en curso (modelo 25 s + email 10 s) antes del límite de 300 s.
const budgetMs = 240_000;

export async function GET(request: Request) {
  if (!isCronRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const result = await runWeeklyReports(new Date(started), started + budgetMs);
    return NextResponse.json(result);
  } catch (error) {
    console.error("[lead-suite-weekly-report]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Weekly report run failed" }, { status: 500 });
  }
}
