import { NextResponse } from "next/server";
import type { Translator } from "@/lib/server/locale";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { AI_RATE, rateLimited } from "@/lib/server/rate-limit";
import { AI_UNAVAILABLE_CODE } from "@/lib/server/ai-provider";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { resolvePayerId } from "@/lib/server/workspace/active";

/** Lifetime free AI messages for accounts without an active plan (never resets). Owners and subscribers are unlimited. */
export const AI_DAILY_LIMIT = 100;
const COUNT_TIMEOUT_MS = 2_500;
// One message = one user request. Chat turns are counted from leadtita_chat_turns (one row per turn, written
// before any model call); a turn's many model/tool calls are never counted. From ai_usage only features with a
// single model call per request are counted (contact_ai_fill).
const COUNTED_FEATURES = ["contact_ai_fill"] as const;

type LimitUser = { id: string; role?: string };
export type AiDailyUsage = { used: number; limit: number; remaining: number; unlimited: boolean };

const UNLIMITED: AiDailyUsage = { used: 0, limit: AI_DAILY_LIMIT, remaining: Number.POSITIVE_INFINITY, unlimited: true };

async function countRecords(collection: string, filter: string, signal: AbortSignal) {
  const query = new URLSearchParams({ filter, perPage: "1", fields: "id" });
  const result = await pocketBaseFetch<{ totalItems?: number }>(`/api/collections/${collection}/records?${query}`, { signal });
  return typeof result.totalItems === "number" && result.totalItems > 0 ? result.totalItems : 0;
}

/**
 * Quien paga el plan de `user`: `payerId` si el caller ya resolvió el scope; si no, el dueño de su negocio activo
 * (una lectura; si falla, él mismo). Un miembro del equipo usa el plan, el cupo gratis y los contadores del dueño.
 */
async function payerOf(user: LimitUser, payerId?: string) {
  if (payerId) return payerId;
  return resolvePayerId(user.id).catch(() => user.id);
}

const TEAM_IDS_MAX = 200;

/** `user = a || user = b …` for the people whose messages count against the payer's free cap. */
export function userAnyOf(ids: string[]): string {
  const unique = [...new Set(ids)].filter(Boolean);
  const parts = unique.map((id) => `user = ${JSON.stringify(id)}`);
  return parts.length === 1 ? parts[0] : `(${parts.join(" || ")})`;
}

/**
 * Everyone whose AI messages are billed to `payer`: the payer plus every member (also removed ones, so removing someone
 * never resets the cap) of the payer's businesses. Chat turns and contact_ai_fill are stored under the person who acted;
 * a lookup that fails or a missing collection leaves just the payer.
 */
async function quotaUserIds(payer: string, actorId: string, signal: AbortSignal): Promise<string[]> {
  const ids = [payer, actorId];
  try {
    const query = new URLSearchParams({ filter: `business.user = ${JSON.stringify(payer)}`, fields: "user", perPage: String(TEAM_IDS_MAX), skipTotal: "1" });
    const members = await pocketBaseFetch<{ items: { user?: string }[] }>(`/api/collections/business_members/records?${query}`, { signal });
    for (const row of members.items) if (row.user) ids.push(row.user);
  } catch (error) {
    if (!(error instanceof PocketBaseRequestError && error.status === 404)) console.error("AI daily limit team lookup failed", error instanceof Error ? error.name : "unknown");
  }
  return ids;
}

/**
 * All-time AI messages billed to `user`'s payer (the business owner when `user` works in someone else's business).
 * The plan and the free cap are the payer's; chat turns and contact_ai_fill are stored per person, so they are counted
 * across the payer and their whole team. Fails open (unlimited) only when a lookup fails, and logs it.
 */
export async function checkAiDailyLimit(user: LimitUser, payerId?: string): Promise<AiDailyUsage> {
  if (user.role === "owner") return UNLIMITED;
  const payer = await payerOf(user, payerId);
  const features = COUNTED_FEATURES.map((feature) => `feature = ${JSON.stringify(feature)}`).join(" || ");
  const signal = AbortSignal.timeout(COUNT_TIMEOUT_MS);
  const [plan, owners] = await Promise.allSettled([hasActivePlan(payer), quotaUserIds(payer, user.id, signal)]);
  if (plan.status === "fulfilled" && plan.value) return UNLIMITED;
  const people = userAnyOf(owners.status === "fulfilled" ? owners.value : [payer, user.id]);
  const [turns, calls] = await Promise.allSettled([
    countRecords("leadtita_chat_turns", `${people} && error_code != ${JSON.stringify(AI_UNAVAILABLE_CODE)}`, signal),
    countRecords("ai_usage", `${people} && (${features})`, signal),
  ]);
  if (turns.status === "rejected" || calls.status === "rejected") {
    const error = turns.status === "rejected" ? turns.reason : calls.status === "rejected" ? calls.reason : null;
    console.error("AI daily limit count failed; allowing request", error instanceof Error ? error.name : "unknown");
    return UNLIMITED;
  }
  const used = turns.value + calls.value;
  const remaining = Math.max(0, AI_DAILY_LIMIT - used);
  if (remaining === 0 && plan.status === "rejected") {
    // Can't confirm the plan: don't block a possible subscriber over a transient error.
    console.error("AI daily limit plan check failed; allowing request", plan.reason instanceof Error ? plan.reason.name : "unknown");
    return UNLIMITED;
  }
  return { used, limit: AI_DAILY_LIMIT, remaining, unlimited: false };
}

/**
 * Shared gate for AI endpoints, run after auth and before any model call: 10 requests/min per user in one bucket
 * across AI endpoints, then (unless `daily: false`) the free lifetime cap. Returns the 429 response, or null to proceed.
 */
export async function aiRequestLimit(user: LimitUser, t: Translator, options: { daily?: boolean; payerId?: string } = {}) {
  if (rateLimited(`ai:${user.id}`, AI_RATE.max, AI_RATE.windowMs)) {
    return NextResponse.json(
      { error: t("aiRateLimited"), code: "ai_rate_limit" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(AI_RATE.windowMs / 1000)) } },
    );
  }
  if (options.daily === false) return null;
  const usage = await checkAiDailyLimit(user, options.payerId);
  if (usage.unlimited || usage.remaining > 0) return null;
  return NextResponse.json(
    { error: t("aiDailyLimit", { limit: usage.limit }), code: "ai_daily_limit", usage: { used: usage.used, limit: usage.limit } },
    { status: 429 },
  );
}
