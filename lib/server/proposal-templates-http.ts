import "server-only";
import type { NextResponse } from "next/server";
import type { AppUser } from "@/lib/server/auth";
import { rateLimited } from "@/lib/server/rate-limit";
import { json, withUser } from "@/lib/server/workspace/http";
import { TemplatesUnavailableError } from "@/lib/server/proposal-templates";

// Privadas: 401 {error:"unauthorized"} sin sesión. Colección sin migrar o PocketBase caído → 503 {error:"templates_unavailable"}.
// Escrituras: 30 por minuto por usuario → 429 {error:"rate_limited"}.
const WRITE_RATE = { max: 30, windowMs: 60_000 } as const;

export const writeLimited = (userId: string) => rateLimited(`proposal-templates:${userId}`, WRITE_RATE.max, WRITE_RATE.windowMs);

export function withTemplates(request: Request, label: string, handler: (user: AppUser) => Promise<NextResponse>): Promise<NextResponse> {
  return withUser(request, label, async (user) => {
    try {
      return await handler(user);
    } catch (error) {
      if (error instanceof TemplatesUnavailableError) return json({ error: "templates_unavailable" }, 503);
      throw error;
    }
  });
}
