import { expect, test, type Page } from "@playwright/test";

// Tope de negocios por plan en /negocios. Sesión y API simuladas en el navegador: nada toca PocketBase.
const user = { id: "biz-limit-e2e", email: "limit@example.com", name: "Limit", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

const business = (id: string, name: string) => ({
  id, name, domain: `${id}.com`, summary: "", location: "Argentina", country: "Argentina", headline: "",
  valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z",
});

async function mock(page: Page, payload: { businesses: ReturnType<typeof business>[]; businessLimit: number | null; canCreateBusiness: boolean }) {
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { ...payload, activeId: payload.businesses[0].id } }));
}

test("en el tope: 'Nuevo negocio' deshabilitado con aviso", async ({ page }) => {
  await mock(page, { businesses: [business("bizlimit00000001", "Uno")], businessLimit: 1, canCreateBusiness: false });
  await page.goto("/negocios");
  const button = page.getByRole("button", { name: "Nuevo negocio" });
  await expect(button).toBeDisabled();
  await expect(page.getByText("Alcanzaste el máximo de 1 negocio de tu plan.")).toBeVisible();
});

test("bajo el tope: 'Nuevo negocio' habilitado y sin aviso", async ({ page }) => {
  await mock(page, { businesses: [business("bizlimit00000001", "Uno")], businessLimit: 3, canCreateBusiness: true });
  await page.goto("/negocios");
  await expect(page.getByRole("button", { name: "Nuevo negocio" })).toBeEnabled();
  await expect(page.getByText(/Alcanzaste el máximo/)).toHaveCount(0);
});

test("claim sin sesión no crea negocios (401)", async ({ request }) => {
  expect((await request.post("/api/explore/claim", { data: {} })).status()).toBe(401);
});
