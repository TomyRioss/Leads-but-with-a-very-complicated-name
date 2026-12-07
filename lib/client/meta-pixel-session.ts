"use client";

import { getSession } from "@/lib/client/session";
import { trackMetaCustomOnce, trackMetaOnce, type MetaPixelCustomEvent, type MetaPixelEvent } from "@/lib/client/meta-pixel";

/** Id of the signed-in user (the session is cached per tab); "" when there is no session or it cannot be read. */
async function currentUserId() {
  const result = await getSession().catch(() => null);
  return result?.user ? String(result.user.id) : "";
}

/** Standard event once per signed-in user. Call it only after the backend confirmed the action. */
export async function trackMetaOnceForSession(name: MetaPixelEvent, params?: Record<string, unknown>, options?: { eventId?: string; suffix?: string }) {
  return trackMetaOnce(await currentUserId(), name, params, options);
}

/** Custom event once per signed-in user. Call it only after the backend confirmed the action. */
export async function trackMetaCustomOnceForSession(name: MetaPixelCustomEvent, params?: Record<string, unknown>, options?: { eventId?: string; suffix?: string }) {
  return trackMetaCustomOnce(await currentUserId(), name, params, options);
}

/** ConnectChannel: once per channel and user. */
export function trackChannelConnected(channel: "whatsapp" | "gmail") {
  return trackMetaCustomOnceForSession("ConnectChannel", { channel }, { suffix: channel });
}

/** FirstOutreach: the first proposal sent by WhatsApp or Gmail, once per user. */
export function trackFirstOutreach() {
  return trackMetaCustomOnceForSession("FirstOutreach");
}
