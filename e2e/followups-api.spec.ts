import { expect, test } from "@playwright/test";

// Seguimiento automático: bloqueo del job del worker sin secreto y de la regla sin sesión. Sin escritura de datos.
test.describe("followups API (bloqueo)", () => {
  test("POST /api/scheduled/followups sin secreto responde 401", async ({ request }) => {
    const response = await request.post("/api/scheduled/followups");
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  test("POST /api/scheduled/followups con secreto incorrecto responde 401", async ({ request }) => {
    const response = await request.post("/api/scheduled/followups", { headers: { authorization: "Bearer secreto-incorrecto" } });
    expect(response.status()).toBe(401);
  });

  test("GET y PUT /api/lead-suite/followups sin sesión responden 401", async ({ request }) => {
    expect((await request.get("/api/lead-suite/followups")).status()).toBe(401);
    const put = await request.put("/api/lead-suite/followups", { data: { enabled: true }, headers: { origin: "http://localhost:3100" } });
    expect([401, 403]).toContain(put.status());
  });
});
