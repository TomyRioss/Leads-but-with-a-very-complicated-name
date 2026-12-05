import { expect, test } from "@playwright/test";

// Equipos (backend): solo bloqueos sin sesión y token inválido. No escribe datos (corre contra PocketBase real).
test("EQUIPOS: API privada sin sesión", async ({ request }) => {
  expect((await request.get("/api/teams")).status()).toBe(401);
  expect((await request.post("/api/teams/invites", { data: { kind: "link", role: "seller" } })).status()).toBe(401);
  expect((await request.delete("/api/teams/invites/abc123")).status()).toBe(401);
  expect((await request.patch("/api/teams/members/abc123", { data: { monthlyCap: 10 } })).status()).toBe(401);
  expect((await request.delete("/api/teams/members/abc123")).status()).toBe(401);
  expect((await request.get("/api/teams/activity")).status()).toBe(401);
  expect((await request.get("/api/teams/activity/export")).status()).toBe(401);
  expect((await request.get("/api/teams/activity/export?format=xlsx")).status()).toBe(401);
});

test("EQUIPOS: unirse con token inválido", async ({ request }) => {
  const peek = await request.get("/api/teams/join?token=invalido");
  expect(peek.status()).toBe(404);
  const body = await peek.json();
  expect(body.error).toBe("invalid_token");
  expect(body.valid).toBe(false);
  expect((await request.post("/api/teams/join", { data: { token: "invalido" } })).status()).toBe(401);
});
