import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/server/cron-auth";
import { renewManualSubscriptions } from "@/lib/server/membership";

export const maxDuration = 120;
const BUDGET_MS = 90_000;

/** Daily Vercel Cron: monthly credits and renewal date of the manual subscriptions that are due (idempotent per month). */
export async function GET(request: Request) {
  if (!isCronRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await renewManualSubscriptions(Date.now() + BUDGET_MS));
  } catch (error) {
    console.error("[subscription-renewals]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Renewal run failed" }, { status: 500 });
  }
}
