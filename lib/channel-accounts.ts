// Cuenta de envío (Gmail / WhatsApp) de quien manda: la del negocio o la propia del vendedor. Funciones puras (el selfcheck las corre con node plano).
// Regla de servidor: un vendedor nunca usa la cuenta del negocio si el dueño no la habilitó o el negocio no la tiene conectada.

import type { TeamRole } from "./teams";

export const SEND_CHANNELS = ["email", "whatsapp"] as const;
export type SendChannel = (typeof SEND_CHANNELS)[number];
export const ACCOUNT_CHOICES = ["own", "business"] as const;
export type AccountChoice = (typeof ACCOUNT_CHOICES)[number];

export const isSendChannel = (value: unknown): value is SendChannel => value === "email" || value === "whatsapp";
export const isAccountChoice = (value: unknown): value is AccountChoice => value === "own" || value === "business";

export type AccountInput = {
  /** Rol del que envía en el negocio; null = sin acceso. */
  role: TeamRole | null | undefined;
  /** El dueño habilitó este canal del negocio para los vendedores. */
  sellersEnabled: boolean;
  businessConnected: boolean;
  ownConnected: boolean;
  /** Elección guardada del miembro; null = automático. */
  selection: AccountChoice | null | undefined;
};

/**
 * Cuenta con la que sale el envío; null = ninguna usable (el caller responde "needs_gmail" / "needs_whatsapp").
 * Dueño y admin siempre usan la del negocio. El vendedor: la elegida si se puede; "business" sin permiso o sin conexión cae a la suya;
 * "own" sin conexión propia NO salta a la del negocio (no se manda por una cuenta que no eligió). Sin elección: la suya y, si no tiene, la del negocio habilitada.
 */
export function pickSendAccount(input: AccountInput): AccountChoice | null {
  if (!input.role) return null;
  if (input.role !== "seller") return input.businessConnected ? "business" : null;
  const businessUsable = input.sellersEnabled && input.businessConnected;
  if (input.selection === "business") return businessUsable ? "business" : input.ownConnected ? "own" : null;
  if (input.selection === "own") return input.ownConnected ? "own" : null;
  return input.ownConnected ? "own" : businessUsable ? "business" : null;
}

/** Elección guardada → valor válido o null (automático). */
export const normalizeAccountChoice = (value: unknown): AccountChoice | null => (isAccountChoice(value) ? value : null);

const BUENOS_AIRES_OFFSET_HOURS = 3; // UTC-3 sin horario de verano

/** Día calendario (YYYY-MM-DD) de `now` en hora de Buenos Aires: el mismo que usan los cupos diarios. */
export function buenosAiresDay(now: Date = new Date()): string {
  return new Date(now.getTime() - BUENOS_AIRES_OFFSET_HOURS * 3_600_000).toISOString().slice(0, 10);
}

/** Cantidad a sumar al contador diario: entero 0..1000; lo inválido es 0. */
export function cleanSendCount(value: unknown): number {
  const count = typeof value === "number" ? Math.trunc(value) : 0;
  return Number.isFinite(count) && count > 0 ? Math.min(count, 1000) : 0;
}
