import { expect, test } from "@playwright/test";

// Rejection only: no valid signature is ever sent, so no payment is simulated and nothing is written.
test("WEBHOOK MERCADO PAGO RECHAZA SIN FIRMA VALIDA", async ({ request }) => {
  const response = await request.post("/api/mercadopago/webhook?data.id=123", {
    data: { type: "subscription_authorized_payment", data: { id: "123" } },
    headers: { "x-signature": "ts=1,v1=deadbeef", "x-request-id": "e2e-0174" },
  });
  // 401 invalid signature (or 503 when Mercado Pago is not configured); never 200.
  expect([401, 503]).toContain(response.status());
});
