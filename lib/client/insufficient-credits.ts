/** Saldo bajo el cual se ofrece pagar (menos de 10 créditos). */
export const LOW_CREDITS_THRESHOLD = 10;
export const INSUFFICIENT_CREDITS_EVENT = "leadta:insufficient-credits";

/** Una acción falló por créditos insuficientes (HTTP 402 de créditos): abre el modal de planes (app/credits-gate.tsx). */
export function notifyInsufficientCredits() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(INSUFFICIENT_CREDITS_EVENT));
}
