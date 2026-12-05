import { expect, test, type Page, type Route } from "@playwright/test";

// Equipos > Miembros > "Cuentas de envío de vendedores". Todo /api/* se simula: nada llega al PocketBase de producción.

const user = { id: "own-1", email: "owner@example.com", name: "Dueña", credits: 900, role: "user", kind: "owner", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const members = [
  { id: "m0", userId: "own-1", name: "Dueña", email: "owner@example.com", role: "owner", monthlyCap: 0, spentThisMonth: 120, active: true },
  { id: "m1", userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", monthlyCap: 200, spentThisMonth: 150, active: true },
];

type Channels = { gmail: boolean; whatsapp: boolean };
type Options = { sellerChannels?: Channels | null; patch?: { status: number; body: unknown } };

async function mockApi(page: Page, options: Options = {}) {
  const patches: unknown[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/auth/me") return json(route, { user, memberships: [] });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: "b1" });
    if (pathname === "/api/teams" && request.method() === "GET") {
      const sellerChannels = options.sellerChannels === undefined ? { gmail: false, whatsapp: false } : options.sellerChannels;
      return json(route, { business: { id: "b1", name: "Loruppa" }, role: "owner", actorId: "own-1", members, invites: [], ...(sellerChannels ? { sellerChannels } : {}) });
    }
    if (pathname === "/api/teams/channels" && request.method() === "PATCH") {
      const body = JSON.parse(request.postData() ?? "{}") as Partial<Channels>;
      patches.push(body);
      if (options.patch) return json(route, options.patch.body, options.patch.status);
      return json(route, { sellerChannels: { gmail: body.gmail ?? false, whatsapp: body.whatsapp ?? false } });
    }
    return json(route, {});
  });
  return patches;
}

const gmail = (page: Page) => page.getByRole("switch", { name: "Los vendedores pueden usar el Gmail del negocio" });
const whatsapp = (page: Page) => page.getByRole("switch", { name: "Los vendedores pueden usar el WhatsApp del negocio" });

test.use({ viewport: { width: 1280, height: 900 } });

test("CUENTAS DE ENVÍO DE VENDEDORES: ambos toggles apagados por defecto, con ayuda", async ({ page }) => {
  await mockApi(page);
  await page.goto("/teams");
  await expect(page.getByRole("heading", { name: "Cuentas de envío de vendedores" })).toBeVisible();
  await expect(gmail(page)).toHaveAttribute("aria-checked", "false");
  await expect(whatsapp(page)).toHaveAttribute("aria-checked", "false");
  await expect(gmail(page)).toHaveAccessibleDescription(/cada vendedor envía solo desde su propia cuenta de Gmail/);
  await expect(whatsapp(page)).toHaveAccessibleDescription(/cada vendedor envía solo desde su propio WhatsApp/);
});

test("CUENTAS DE ENVÍO DE VENDEDORES: sin sellerChannels (backend viejo) se muestran apagados", async ({ page }) => {
  await mockApi(page, { sellerChannels: null });
  await page.goto("/teams");
  await expect(gmail(page)).toHaveAttribute("aria-checked", "false");
  await expect(whatsapp(page)).toHaveAttribute("aria-checked", "false");
});

test("CUENTAS DE ENVÍO DE VENDEDORES: clic en Gmail envía PATCH {gmail:true} y queda activo", async ({ page }) => {
  const patches = await mockApi(page);
  await page.goto("/teams");
  await gmail(page).click();
  await expect(gmail(page)).toHaveAttribute("aria-checked", "true");
  await expect(whatsapp(page)).toHaveAttribute("aria-checked", "false");
  expect(patches).toEqual([{ gmail: true }]);
});

test("CUENTAS DE ENVÍO DE VENDEDORES: se opera con teclado (Espacio)", async ({ page }) => {
  const patches = await mockApi(page);
  await page.goto("/teams");
  await whatsapp(page).focus();
  await page.keyboard.press("Space");
  await expect(whatsapp(page)).toHaveAttribute("aria-checked", "true");
  expect(patches).toEqual([{ whatsapp: true }]);
});

test("CUENTAS DE ENVÍO DE VENDEDORES: si el PATCH falla, revierte y muestra el error", async ({ page }) => {
  await mockApi(page, { patch: { status: 403, body: { error: "forbidden" } } });
  await page.goto("/teams");
  await gmail(page).click();
  await expect(page.getByText("No tenés permiso para hacer esto.")).toBeVisible();
  await expect(gmail(page)).toHaveAttribute("aria-checked", "false");
  await expect(gmail(page)).toBeEnabled();
});

test("CUENTAS DE ENVÍO DE VENDEDORES: respeta el estado guardado {gmail:true, whatsapp:false}", async ({ page }) => {
  await mockApi(page, { sellerChannels: { gmail: true, whatsapp: false } });
  await page.goto("/teams");
  await expect(gmail(page)).toHaveAttribute("aria-checked", "true");
  await expect(whatsapp(page)).toHaveAttribute("aria-checked", "false");
});

test("CUENTAS DE ENVÍO DE VENDEDORES: captura desktop y móvil", async ({ page }) => {
  test.skip(!process.env.CHANNELS_SHOT, "solo con CHANNELS_SHOT");
  await mockApi(page, { sellerChannels: { gmail: true, whatsapp: false } });
  await page.goto("/teams");
  await expect(gmail(page)).toBeVisible();
  await page.screenshot({ path: `${process.env.CHANNELS_SHOT}-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(gmail(page)).toBeVisible();
  await page.screenshot({ path: `${process.env.CHANNELS_SHOT}-mobile.png`, fullPage: true });
});
