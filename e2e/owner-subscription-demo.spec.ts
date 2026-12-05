import { expect, test, type Page } from "@playwright/test";

// Owner > Suscripciones: marcar/quitar "Demo" excluye la suscripción del MRR (tabla y Resumen).
// Sesión y API simuladas en el navegador (page.route): ningún request de UI toca PocketBase (e2e corre contra producción).
// El 401 se prueba contra el servidor real: sin sesión no se llega a PocketBase.
const owner = { id: "u0", email: "owner@leadta.test", name: "Owner", credits: 999, role: "owner", access: "ok", trialEndsAt: "" };
type Sub = { id: string; userId: string; userEmail: string; planId: string; status: string; priceArs: number; monthlyCredits: number; externalReference: string; isDemo: boolean; created: string };
const sub = (id: string, email: string, planId: string, status: string, priceArs: number): Sub => ({ id, userId: `u-${id}`, userEmail: email, planId, status, priceArs, monthlyCredits: 100, externalReference: "mp_x", isDemo: false, created: "2026-11-01T10:00:00.000Z" });
const mrrOf = (subs: Sub[]) => subs.filter((s) => s.status === "authorized" && !s.isDemo).reduce((sum, s) => sum + s.priceArs, 0);

async function mockOwner(page: Page, subs: Sub[], patches: { url: string; body: unknown }[]) {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: owner } }));
  await page.route("**/api/owner/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/owner/me") return route.fulfill({ json: { ok: true } });
    if (url.pathname === "/api/owner/subscriptions") return route.fulfill({ json: { items: subs, page: 1, totalPages: 1, totalItems: subs.length, mrrArs: mrrOf(subs) } });
    const demo = url.pathname.match(/^\/api\/owner\/subscriptions\/([^/]+)\/demo$/);
    if (demo && request.method() === "PATCH") {
      const body = request.postDataJSON() as { isDemo: boolean };
      patches.push({ url: url.pathname, body });
      const row = subs.find((s) => s.id === demo[1])!;
      row.isDemo = body.isDemo;
      return route.fulfill({ json: { isDemo: row.isDemo } });
    }
    if (url.pathname === "/api/owner/overview") {
      return route.fulfill({ json: { mrrArs: mrrOf(subs), activeSubscriptions: subs.filter((s) => s.status === "authorized" && !s.isDemo).length, pausedSubscriptions: 0, totalUsers: 3, newUsers30d: 1, creditsInCirculation: 10, revenue30dArs: 0, planBreakdown: [] } });
    }
    return route.fulfill({ json: { items: [], page: 1, totalPages: 1, totalItems: 0 } });
  });
}

// "$ 35.000" (separador de miles y espacio duro según ICU): se compara por el monto con "." de miles, tolerando el espacio.
const ars = (value: number) => new RegExp(String.raw`\$\s?` + value.toLocaleString("es-AR").replace(".", String.raw`\.`));

test("api owner/subscriptions/[id]/demo: sin sesión responde 401 y no escribe", async ({ request }) => {
  const response = await request.patch("/api/owner/subscriptions/abc123abc123abc/demo", { data: { isDemo: true } });
  expect(response.status()).toBe(401);
});

test("owner suscripciones: marcar demo cambia badge, fila y MRR; quitar demo lo revierte", async ({ page }) => {
  const subs = [sub("s1", "uno@empresa.test", "starter", "authorized", 10000), sub("s2", "dos@empresa.test", "growth", "authorized", 25000), sub("s3", "tres@empresa.test", "growth", "canceled", 25000)];
  const patches: { url: string; body: unknown }[] = [];
  await mockOwner(page, subs, patches);
  await page.goto("/owner?s=suscripciones");

  const mrr = page.getByTestId("subscriptions-mrr");
  await expect(mrr).toContainText(ars(35000));
  await expect(page.getByTestId("demo-badge")).toHaveCount(0);

  const row = page.getByRole("row", { name: /dos@empresa.test/ });
  // "Marcar demo" vive en el menú secundario ⋯ de la fila, no a la vista.
  await expect(page.getByRole("button", { name: "Marcar demo" })).toHaveCount(0);
  await row.getByTestId("row-menu").click();
  await page.getByRole("menuitem", { name: "Marcar demo" }).click();
  await expect(row.getByTestId("demo-badge")).toHaveText("Demo");
  await expect(mrr).toContainText(ars(10000));
  expect(patches).toEqual([{ url: "/api/owner/subscriptions/s2/demo", body: { isDemo: true } }]);
  await page.screenshot({ path: "test-results/owner-subscription-demo.png", fullPage: false });

  // El Resumen refleja el MRR sin la suscripción demo.
  await page.goto("/owner?s=resumen");
  await expect(page.getByText(ars(10000)).first()).toBeVisible();

  // Fila sin acciones (cancelada) también se puede marcar.
  await page.goto("/owner?s=suscripciones");
  const closed = page.getByRole("row", { name: /tres@empresa.test/ });
  await expect(closed.getByText("Sin acciones")).toHaveCount(0);
  await closed.getByTestId("row-menu").click();
  await page.getByRole("menuitem", { name: "Marcar demo" }).click();
  await expect(closed.getByTestId("demo-badge")).toBeVisible();

  await row.getByTestId("row-menu").click();
  await page.getByRole("menuitem", { name: "Quitar demo" }).click();
  await expect(row.getByTestId("demo-badge")).toHaveCount(0);
  await expect(mrr).toContainText(ars(35000));
  expect(patches.at(-1)).toEqual({ url: "/api/owner/subscriptions/s2/demo", body: { isDemo: false } });
});
