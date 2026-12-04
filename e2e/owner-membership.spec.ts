import { expect, test, type Page } from "@playwright/test";

// Owner > usuario > "Membresía": asignar plan manual / custom / link de Mercado Pago, editar límites y plantillas.
// Sesión y API simuladas en el navegador (page.route): ningún request de UI toca PocketBase (e2e corre contra producción).
// El 401 se prueba contra el servidor real: sin sesión no se llega a PocketBase.
const owner = { id: "u0", email: "owner@leadta.test", name: "Owner", credits: 999, role: "owner", access: "ok", trialEndsAt: "" };
const target = { id: "u1", email: "cliente@empresa.test", name: "Cliente", credits: 10, created: new Date().toISOString(), phone: "", lastActivity: "", role: "user", ownerContacted: false, subscription: null };
const view = (extra: object = {}) => ({ id: "s1", planId: "custom", planName: "Agencia", status: "authorized", billing: "manual", price: 100, currency: "USD", monthlyCredits: 500, limits: { whatsappMonthly: 2000, maxBusinesses: 12 }, periodEnd: "2027-01-03", endsAt: "", templateId: "", checkoutUrl: "", expired: false, ...extra });

async function mockOwner(page: Page, state: { membership: ReturnType<typeof view> | null; templates: object[]; posts: { url: string; body: Record<string, unknown> }[] }) {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: owner } }));
  await page.route("**/api/owner/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname === "/api/owner/me") return route.fulfill({ json: { ok: true } });
    if (url.pathname === "/api/owner/users") return route.fulfill({ json: { items: [target], page: 1, totalPages: 1, totalItems: 1 } });
    if (/^\/api\/owner\/users\/[^/]+$/.test(url.pathname)) return route.fulfill({ json: { user: target, subscriptions: [], payments: [] } });
    if (url.pathname === "/api/owner/memberships" && method === "GET") return route.fulfill({ json: { membership: state.membership, templates: state.templates } });
    if (method !== "GET") {
      const body = request.postDataJSON() ?? {};
      state.posts.push({ url: `${method} ${url.pathname}`, body });
      if (url.pathname === "/api/owner/memberships") {
        const spec = body.spec as { name: string; price: number; currency: string; credits: number; limits: object } | undefined;
        state.membership = body.billing === "mercadopago"
          ? view({ status: "creating", billing: "mercadopago", checkoutUrl: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=abc", planName: spec?.name ?? "Starter" })
          : view({ planName: spec?.name ?? "Starter", planId: spec ? "custom" : String(body.planId), price: spec?.price ?? 15, currency: spec?.currency ?? "ARS", monthlyCredits: spec?.credits ?? 350, limits: spec?.limits ?? {} });
        return route.fulfill({ status: 201, json: { membership: state.membership, checkoutUrl: state.membership.checkoutUrl } });
      }
      if (/^\/api\/owner\/memberships\/[^/]+$/.test(url.pathname) && state.membership) {
        state.membership = { ...state.membership, monthlyCredits: Number(body.credits), limits: body.limits as typeof state.membership.limits };
        return route.fulfill({ json: state.membership });
      }
      if (url.pathname === "/api/owner/plan-templates") {
        state.templates = [...state.templates, { id: "t1", ...body }];
        return route.fulfill({ status: 201, json: state.templates.at(-1) });
      }
    }
    return route.fulfill({ json: {} });
  });
}

async function openDrawer(page: Page) {
  await page.goto("/owner?s=usuarios");
  await page.getByRole("button", { name: /Administrar/ }).first().click();
  await expect(page.getByTestId("membership-manager")).toBeVisible();
}

test("api owner/memberships y plan-templates: sin sesión responden 401", async ({ request }) => {
  for (const url of ["/api/owner/memberships?userId=abc123", "/api/owner/plan-templates"]) {
    expect((await request.get(url)).status(), url).toBe(401);
  }
  expect((await request.post("/api/owner/memberships", { data: {} })).status()).toBe(401); // sin sesión no se escribe nada
  expect((await request.get("/api/scheduled/subscription-renewals")).status()).toBe(401);
});

test("owner membresía: asigna Starter manual", async ({ page }) => {
  const state = { membership: null as ReturnType<typeof view> | null, templates: [], posts: [] as { url: string; body: Record<string, unknown> }[] };
  await mockOwner(page, state);
  await openDrawer(page);
  await page.getByRole("button", { name: "Asignar plan" }).click();
  await page.getByRole("button", { name: "Asignar ahora" }).click();
  await expect(page.getByTestId("membership-manager").getByText("Plan asignado.")).toBeVisible();
  expect(state.posts[0].body).toMatchObject({ userId: "u1", kind: "standard", planId: "starter", billing: "manual" });
});

test("owner membresía: crea plan custom en USD con límites y lo guarda como plantilla", async ({ page }) => {
  const state = { membership: null as ReturnType<typeof view> | null, templates: [], posts: [] as { url: string; body: Record<string, unknown> }[] };
  await mockOwner(page, state);
  await openDrawer(page);
  await page.getByRole("button", { name: "Plantillas" }).click();
  await page.getByRole("button", { name: "Nueva plantilla" }).click();
  await page.getByLabel("Nombre del plan").fill("Agencia");
  await page.getByLabel("Créditos por mes").fill("500");
  await page.getByLabel("Precio", { exact: true }).fill("100");
  await page.getByLabel("Moneda").selectOption("USD");
  await page.getByLabel("Negocios").fill("12");
  await page.getByRole("button", { name: "Guardar plantilla" }).click();
  await expect(page.getByText("Agencia", { exact: true }).first()).toBeVisible();
  expect(state.posts[0]).toMatchObject({ url: "POST /api/owner/plan-templates", body: { name: "Agencia", currency: "USD", credits: 500, price: 100 } });

  await page.getByRole("button", { name: "Volver" }).click();
  await page.getByRole("button", { name: "Asignar plan" }).click();
  await page.getByTestId("membership-manager").getByRole("combobox").first().selectOption({ label: "Plantilla: Agencia" });
  await expect(page.getByLabel("Nombre del plan")).toHaveValue("Agencia");
  await page.getByRole("button", { name: "Asignar ahora" }).click();
  await expect(page.getByTestId("membership-manager").getByText("Plan asignado.")).toBeVisible();
  const assign = state.posts.find((post) => post.url === "POST /api/owner/memberships");
  expect(assign?.body).toMatchObject({ kind: "custom", billing: "manual", templateId: "t1", spec: { name: "Agencia", currency: "USD", limits: { maxBusinesses: 12 } } });
  await expect(page.getByTestId("membership-manager").getByText("Manual", { exact: true })).toBeVisible();
  if (process.env.OWNER_MEMBERSHIP_SHOTS) await page.getByTestId("membership-manager").screenshot({ path: `${process.env.OWNER_MEMBERSHIP_SHOTS}/membership.png` });
});

test("owner membresía: link de Mercado Pago con precio custom y edición de límites", async ({ page }) => {
  const state = { membership: null as ReturnType<typeof view> | null, templates: [], posts: [] as { url: string; body: Record<string, unknown> }[] };
  await mockOwner(page, state);
  await openDrawer(page);
  await page.getByRole("button", { name: "Asignar plan" }).click();
  await page.getByTestId("membership-manager").getByRole("combobox").first().selectOption("custom");
  await page.getByLabel("Nombre del plan").fill("Pro a medida");
  await page.getByLabel("Precio", { exact: true }).fill("45000");
  await page.getByLabel(/Link de Mercado Pago/).check();
  await page.getByRole("button", { name: "Generar link de pago" }).click();
  await expect(page.getByLabel("Link de pago")).toHaveValue(/mercadopago\.com\.ar/);
  expect(state.posts[0].body).toMatchObject({ billing: "mercadopago", kind: "custom", spec: { price: 45000, currency: "ARS" } });

  // Pago confirmado (lo hace el webhook): el plan queda activo y se pueden editar los límites.
  state.membership = view({ billing: "mercadopago", currency: "ARS", price: 45000 });
  await page.reload();
  await page.getByRole("button", { name: /Administrar/ }).first().click();
  await page.getByRole("button", { name: "Editar límites" }).click();
  await page.getByLabel("WhatsApp por mes", { exact: true }).fill("5000");
  await page.getByTestId("membership-manager").getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByTestId("membership-manager").getByText("Membresía actualizada.")).toBeVisible();
  expect(state.posts.at(-1)).toMatchObject({ body: { limits: { whatsappMonthly: 5000, maxBusinesses: 12 } } });
});
