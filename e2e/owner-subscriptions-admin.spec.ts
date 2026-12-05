import { expect, test, type Page } from "@playwright/test";

// Owner > Suscripciones: administración completa (nueva suscripción custom, editar, cambiar plan, pausar, menú "⋯" con acciones secundarias).
// Sesión y API simuladas en el navegador (page.route): ningún request de UI toca PocketBase (e2e corre contra producción).
// El 401 se prueba contra el servidor real: sin sesión no se llega a PocketBase.
const owner = { id: "u0", email: "owner@leadta.test", name: "Owner", credits: 999, role: "owner", access: "ok", trialEndsAt: "" };

type Row = {
  id: string; userId: string; userEmail: string; planId: string; planName: string; status: string; billing: "manual" | "mercadopago";
  priceArs: number; priceUsd: number; monthlyCredits: number; limits: Record<string, number>; periodEnd: string; endsAt: string; checkoutUrl: string;
  externalReference: string; isDemo: boolean; created: string;
};
const row = (id: string, email: string, extra: Partial<Row> = {}): Row => ({
  id, userId: `u-${id}`, userEmail: email, planId: "growth", planName: "Growth", status: "authorized", billing: "mercadopago", priceArs: 75000, priceUsd: 50, monthlyCredits: 1750,
  limits: {}, periodEnd: "", endsAt: "", checkoutUrl: "", externalReference: "mp_x", isDemo: false, created: "2026-11-01T10:00:00.000Z", ...extra,
});
type Call = { method: string; path: string; body: Record<string, unknown> };
type State = { rows: Row[]; calls: Call[]; templates: { id: string; name: string; credits: number; price: number; currency: string; priceUsd: number; limits: object }[] };

const mrr = (rows: Row[]) => rows.filter((r) => r.status === "authorized" && !r.isDemo);

async function mockOwner(page: Page, state: State) {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: owner } }));
  await page.route("**/api/owner/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;
    if (path === "/api/owner/me") return route.fulfill({ json: { ok: true } });
    if (path === "/api/owner/subscriptions") {
      const live = mrr(state.rows);
      return route.fulfill({ json: { items: state.rows, page: 1, totalPages: 1, totalItems: state.rows.length, mrrArs: live.reduce((sum, r) => sum + r.priceArs, 0), mrrUsd: live.reduce((sum, r) => sum + r.priceUsd, 0) } });
    }
    if (path === "/api/owner/users") {
      const q = url.searchParams.get("q") ?? "";
      return route.fulfill({ json: { items: [{ id: "u-new", email: "nuevo@empresa.test", name: "Nuevo" }, { id: "u-new2", email: "nuevo.dos@empresa.test", name: "" }].filter((u) => u.email.includes(q)), page: 1, totalPages: 1, totalItems: 2 } });
    }
    if (path === "/api/owner/plan-templates" && method === "GET") return route.fulfill({ json: { items: state.templates } });
    if (method !== "GET") {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      state.calls.push({ method, path, body });
      if (path === "/api/owner/memberships" && method === "POST") {
        const spec = body.spec as { name: string; price: number; currency: string; priceUsd?: number; credits: number; limits: Record<string, number> } | undefined;
        const mp = body.billing === "mercadopago";
        state.rows.unshift(row("new1", "nuevo@empresa.test", {
          planId: spec ? "custom" : String(body.planId), planName: spec?.name ?? "Growth", billing: mp ? "mercadopago" : "manual", status: mp ? "creating" : "authorized",
          priceArs: spec ? (spec.currency === "ARS" ? spec.price : 0) : 75000, priceUsd: spec?.priceUsd ?? 50, monthlyCredits: spec?.credits ?? 1750, limits: spec?.limits ?? {},
          checkoutUrl: mp ? "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=abc" : "", created: "2026-12-04T10:00:00.000Z",
        }));
        return route.fulfill({ status: 201, json: { membership: state.rows[0], checkoutUrl: state.rows[0].checkoutUrl } });
      }
      if (path === "/api/owner/plan-templates" && method === "POST") return route.fulfill({ status: 201, json: { id: "t1", ...body } });
      const edit = path.match(/^\/api\/owner\/memberships\/([^/]+)$/);
      if (edit && method === "PATCH") {
        const target = state.rows.find((r) => r.id === edit[1])!;
        Object.assign(target, {
          ...(body.name ? { planName: body.name } : {}), ...(body.planId ? { planId: body.planId } : {}),
          ...(typeof body.price === "number" ? { priceArs: body.price } : {}), ...(typeof body.priceUsd === "number" ? { priceUsd: body.priceUsd } : {}),
          ...(typeof body.credits === "number" ? { monthlyCredits: body.credits } : {}), ...(body.limits ? { limits: body.limits } : {}),
        });
        return route.fulfill({ json: target });
      }
      const status = path.match(/^\/api\/owner\/subscriptions\/([^/]+)$/);
      if (status && method === "PATCH") {
        const target = state.rows.find((r) => r.id === status[1])!;
        target.status = body.status === "cancelled" ? "canceled" : String(body.status);
        return route.fulfill({ json: { status: target.status } });
      }
      const demo = path.match(/^\/api\/owner\/subscriptions\/([^/]+)\/demo$/);
      if (demo && method === "PATCH") {
        const target = state.rows.find((r) => r.id === demo[1])!;
        target.isDemo = Boolean(body.isDemo);
        return route.fulfill({ json: { isDemo: target.isDemo } });
      }
    }
    return route.fulfill({ json: { items: [], page: 1, totalPages: 1, totalItems: 0 } });
  });
}
const newState = (rows: Row[]): State => ({ rows, calls: [], templates: [{ id: "t9", name: "Agencia", credits: 800, price: 90000, currency: "ARS", priceUsd: 80, limits: { whatsappMonthly: 2000 } }] });
const ars = (value: number) => new RegExp(String.raw`\$\s?` + value.toLocaleString("es-AR").replace(/\./g, String.raw`\.`));
const usd = (value: number) => new RegExp(String.raw`US\$\s?` + value);

test("api owner/memberships/[id] PATCH sin sesión: 401 y no escribe", async ({ request }) => {
  const response = await request.patch("/api/owner/memberships/abc123abc123abc", { data: { priceUsd: 10 } });
  expect(response.status()).toBe(401);
});

test("owner suscripciones: acciones secundarias en el menú ⋯ y columnas ARS/USD sin recortes", async ({ page }) => {
  const state = newState([row("s1", "uno@empresa.test"), row("s2", "dos@empresa.test", { planId: "custom", planName: "Growth 500", billing: "manual", priceArs: 35000, priceUsd: 30, monthlyCredits: 500 }), row("s3", "tres@empresa.test", { status: "canceled" })]);
  await mockOwner(page, state);
  await page.goto("/owner?s=suscripciones");

  // Texto correcto y MRR en ARS y USD.
  await expect(page.getByText("sistema externo")).toHaveCount(0);
  await expect(page.getByTestId("subscriptions-mrr")).toContainText(ars(110000));
  await expect(page.getByTestId("subscriptions-mrr-usd")).toContainText(usd(80));

  // Columnas Precio ARS / Precio USD en la fila custom.
  const custom = page.getByRole("row", { name: /dos@empresa.test/ });
  await expect(custom).toContainText("Growth 500");
  await expect(custom).toContainText(ars(35000));
  await expect(custom).toContainText(usd(30));

  // "Marcar demo" ya no está a la vista: solo Editar y el menú.
  await expect(page.getByRole("button", { name: "Marcar demo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancelar", exact: true })).toHaveCount(0);
  await expect(page.getByText("Sin acciones")).toHaveCount(0);

  // La tabla entra en el ancho (sin scroll horizontal ni "Cancelar" recortado) y la columna de acciones queda alineada entre filas.
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const wrap = page.locator("table").locator("xpath=..");
    await expect.poll(() => wrap.evaluate((element) => element.scrollWidth - element.clientWidth), { message: `desborde horizontal a ${width}px` }).toBeLessThanOrEqual(1);
    const wrapBox = (await wrap.boundingBox())!;
    const lefts: number[] = [];
    for (const email of ["uno@empresa.test", "dos@empresa.test", "tres@empresa.test"]) {
      const box = (await page.getByRole("row", { name: new RegExp(email) }).getByTestId("row-menu").boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width + 1);
      lefts.push(Math.round(box.x));
    }
    expect(new Set(lefts).size).toBe(1);
    await page.screenshot({ path: `test-results/owner-subscriptions-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole("row", { name: /tres@empresa.test/ }).getByRole("button", { name: /^Editar/ })).toHaveCount(0);

  // Menú de una fila activa: pausar, cambiar plan, demo y cancelar (peligro, separado).
  await custom.getByTestId("row-menu").click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Pausar", "Cambiar plan", "Marcar demo", "Cancelar suscripción"]);
  await page.screenshot({ path: "test-results/owner-subscriptions-menu.png" });
  await menu.getByRole("menuitem", { name: "Marcar demo" }).click();
  await expect(custom.getByTestId("demo-badge")).toBeVisible();
  expect(state.calls.at(-1)).toEqual({ method: "PATCH", path: "/api/owner/subscriptions/s2/demo", body: { isDemo: true } });

  // Pausar pide confirmación y manda el estado.
  await custom.getByTestId("row-menu").click();
  await page.getByRole("menuitem", { name: "Pausar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();
  await expect.poll(() => state.calls.at(-1)).toEqual({ method: "PATCH", path: "/api/owner/subscriptions/s2", body: { status: "paused" } });
  await custom.getByTestId("row-menu").click();
  await expect(page.getByRole("menuitem", { name: "Reactivar" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Fila cancelada: el menú solo ofrece demo (sin cancelar ni cambiar plan).
  await page.getByRole("row", { name: /tres@empresa.test/ }).getByTestId("row-menu").click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Marcar demo"]);
});

test("owner suscripciones: nueva suscripción custom partiendo de Growth (500 leads a $35.000, USD de referencia)", async ({ page }) => {
  const state = newState([row("s1", "uno@empresa.test")]);
  await mockOwner(page, state);
  await page.goto("/owner?s=suscripciones");
  await page.getByRole("button", { name: "Nueva suscripción" }).click();
  const drawer = page.getByTestId("subscription-drawer");
  await expect(drawer).toBeVisible();

  // Validación: sin usuario ni nombre no se envía nada.
  await drawer.getByLabel("Nombre del plan").fill("");
  await drawer.getByRole("button", { name: "Crear suscripción" }).click();
  await expect(drawer.getByText("Elegí un usuario.")).toBeVisible();
  await expect(drawer.getByText("Este campo es obligatorio.")).toBeVisible();
  expect(state.calls).toHaveLength(0);

  // Usuario por email.
  await drawer.getByRole("searchbox", { name: "Buscar usuario por email" }).fill("nuevo@");
  await drawer.getByRole("button", { name: /nuevo@empresa.test/ }).click();
  await expect(drawer.getByTestId("picked-user")).toHaveText("nuevo@empresa.test");

  // Growth con otros créditos, precio y USD: pasa a plan custom.
  await drawer.getByLabel("Plan base").selectOption("growth");
  await expect(drawer.getByLabel("Precio ARS por mes")).toHaveValue("75000");
  await drawer.getByLabel("Nombre del plan").fill("Growth 500");
  await drawer.getByLabel("Créditos (leads) por mes").fill("500");
  await drawer.getByLabel("Precio ARS por mes").fill("35000");
  await drawer.getByLabel("Precio USD por mes").fill("30");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "test-results/owner-subscriptions-drawer-1440.png" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: "test-results/owner-subscriptions-drawer-1280.png" });
  await drawer.getByRole("button", { name: "Crear suscripción" }).click();

  await expect(page.getByText("Suscripción creada.").first()).toBeVisible();
  await expect(drawer).toHaveCount(0);
  const post = state.calls.find((c) => c.path === "/api/owner/memberships")!;
  expect(post.body).toMatchObject({ userId: "u-new", billing: "manual", kind: "custom", spec: { name: "Growth 500", credits: 500, price: 35000, currency: "ARS", priceUsd: 30 } });
  expect((post.body.spec as { limits: Record<string, number> }).limits).toMatchObject({ whatsappMonthly: 750, maxBusinesses: 5 });
  const created = page.getByRole("row", { name: /nuevo@empresa.test/ });
  await expect(created).toContainText(ars(35000));
  await expect(created).toContainText(usd(30));
  await expect(page.getByTestId("subscriptions-mrr")).toContainText(ars(110000));
});

test("owner suscripciones: plan nuevo desde cero (1000 mensajes a $150.000) con link de Mercado Pago y plantilla", async ({ page }) => {
  const state = newState([]);
  await mockOwner(page, state);
  await page.goto("/owner?s=suscripciones");
  await page.getByRole("button", { name: "Nueva suscripción" }).click();
  const drawer = page.getByTestId("subscription-drawer");
  await drawer.getByRole("searchbox", { name: "Buscar usuario por email" }).fill("nuevo");
  await drawer.getByRole("button", { name: /^nuevo@empresa.test/ }).click();
  await drawer.getByLabel("Plan base").selectOption("custom");
  await drawer.getByLabel("Nombre del plan").fill("1000 mensajes");
  await drawer.getByLabel("Créditos (leads) por mes").fill("0");
  await drawer.getByLabel("WhatsApp por mes").fill("1000");
  await drawer.getByLabel("Precio ARS por mes").fill("150000");
  await drawer.getByLabel("Guardar también como plantilla").check();

  // Mercado Pago exige precio ARS: con solo USD se bloquea.
  await drawer.getByLabel(/Link de Mercado Pago/).check();
  await drawer.getByLabel("Precio ARS por mes").fill("");
  await drawer.getByLabel("Precio USD por mes").fill("150");
  await drawer.getByRole("button", { name: "Generar link de pago" }).click();
  await expect(drawer.getByText("Mercado Pago cobra en pesos: ingresá el precio ARS.")).toBeVisible();
  expect(state.calls).toHaveLength(0);

  await drawer.getByLabel("Precio ARS por mes").fill("150000");
  await drawer.getByRole("button", { name: "Generar link de pago" }).click();
  await expect(drawer.getByTestId("payment-link-panel")).toBeVisible();
  await expect(drawer.getByLabel("Link de pago")).toHaveValue(/mercadopago\.com\.ar/);
  expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /api/owner/memberships", "POST /api/owner/plan-templates"]);
  expect(state.calls[0].body).toMatchObject({ billing: "mercadopago", kind: "custom", spec: { name: "1000 mensajes", price: 150000, currency: "ARS", priceUsd: 150, limits: { whatsappMonthly: 1000 } } });
  expect(state.calls[1].body).toMatchObject({ name: "1000 mensajes", price: 150000 });
  await drawer.getByRole("button", { name: "Listo" }).click();
  await expect(page.getByRole("row", { name: /nuevo@empresa.test/ })).toContainText("Mercado Pago");
});

test("owner suscripciones: editar precio/límites y cambiar de plan (MP no edita el precio en pesos)", async ({ page }) => {
  const state = newState([row("s1", "uno@empresa.test"), row("s2", "dos@empresa.test", { planId: "custom", planName: "Growth 500", billing: "manual", priceArs: 35000, priceUsd: 30, monthlyCredits: 500 })]);
  await mockOwner(page, state);
  await page.goto("/owner?s=suscripciones");

  // Manual: precio y créditos editables; solo viaja lo editable.
  await page.getByRole("button", { name: "Editar la suscripción de dos@empresa.test" }).click();
  const drawer = page.getByTestId("subscription-drawer");
  await expect(drawer.getByLabel("Nombre del plan")).toHaveValue("Growth 500");
  await expect(drawer.getByLabel("Precio ARS por mes")).toHaveValue("35000");
  await expect(drawer.getByLabel("Precio USD por mes")).toHaveValue("30");
  await drawer.getByLabel("Precio ARS por mes").fill("40000");
  await drawer.getByLabel("Créditos (leads) por mes").fill("600");
  await drawer.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Suscripción actualizada.").first()).toBeVisible();
  expect(state.calls.at(-1)).toMatchObject({ method: "PATCH", path: "/api/owner/memberships/s2", body: { price: 40000, priceUsd: 30, credits: 600, name: "Growth 500", endsAt: null } });
  expect(state.calls.at(-1)!.body).not.toHaveProperty("planId");
  await expect(page.getByRole("row", { name: /dos@empresa.test/ })).toContainText(ars(40000));

  // Mercado Pago: precio en pesos bloqueado; la referencia USD sí se edita.
  await page.getByRole("button", { name: "Editar la suscripción de uno@empresa.test" }).click();
  await expect(drawer.getByLabel("Precio ARS por mes")).toBeDisabled();
  await drawer.getByLabel("Precio USD por mes").fill("55");
  await drawer.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(drawer).toHaveCount(0);
  const mpPatch = state.calls.at(-1)!;
  expect(mpPatch.path).toBe("/api/owner/memberships/s1");
  expect(mpPatch.body).toMatchObject({ priceUsd: 55 });
  expect(mpPatch.body).not.toHaveProperty("price");

  // Cambiar plan desde el menú: abre el panel con el selector de plan enfocado y manda planId.
  await page.getByRole("row", { name: /dos@empresa.test/ }).getByTestId("row-menu").click();
  await page.getByRole("menuitem", { name: "Cambiar plan" }).click();
  await expect(drawer.getByLabel("Plan base")).toBeFocused();
  await drawer.getByLabel("Plan base").selectOption("starter");
  await expect(drawer.getByLabel("Precio ARS por mes")).toHaveValue("25000");
  await drawer.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(drawer).toHaveCount(0);
  expect(state.calls.at(-1)).toMatchObject({ path: "/api/owner/memberships/s2", body: { planId: "starter", name: "Starter", price: 25000, priceUsd: 15, credits: 350 } });
});
