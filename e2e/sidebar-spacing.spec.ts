import { expect, test, type Page } from "@playwright/test";

// Espaciado del sidebar principal (ORQ-1-0213) a 1440x800. Sesión y API simuladas: nada toca PocketBase.
// Medidas antes del cambio: negocio activo → pill de usuario 26px; gap entre ítems del menú 2px; divisor → Leadtita 12px.
const user = { id: "sp-e2e", email: "spacing@example.com", name: "SP", credits: 120, role: "owner", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "saas de reservas", domain: "", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const BEFORE = { businessToAccount: 26, menuGap: 2, dividerToLeadtita: 12 };

test.use({ viewport: { width: 1440, height: 800 } });

async function mockSession(page: Page) {
  // Primeros pasos plegados: este test mide el espaciado del menú, no la sección de onboarding.
  await page.addInitScript(() => localStorage.setItem("leadta.sideOnboardingOpen", "0"));
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [business] } }));
  await page.route(/\/api\/(sales-campaigns|proposals)(\?|$)/, (route) => route.fulfill({ json: { campaigns: [], proposals: [], items: [] } }));
}

function measure(page: Page) {
  return page.locator(".side-nav").evaluate((nav) => {
    const box = (el: Element | null) => el!.getBoundingClientRect();
    const business = box(nav.querySelector(".side-nav-business button.side-nav-item"));
    const account = box(nav.querySelector(".side-nav-account-trigger"));
    const items = [...nav.querySelectorAll(".side-nav-list > li:not([data-sidebar-onboarding])")].map((li) => li.getBoundingClientRect());
    const panel = nav.querySelector(".side-nav-panel")!;
    const last = box(nav.querySelector(".side-nav-foot"));
    return {
      businessToAccount: Math.round(account.top - business.bottom),
      accountToCredits: Math.round(items[0].top - account.bottom),
      // Ítems del menú desde Leadtita (el primero es la pill de créditos con el divisor).
      menuGaps: items.slice(2).map((item, index) => Math.round(item.top - items[index + 1].bottom)),
      itemHeights: items.slice(2).map((item) => Math.round(item.height)),
      dividerToLeadtita: Math.round(items[1].top - items[0].bottom),
      panelOverflow: panel.scrollHeight - panel.clientHeight,
      lastBottom: last.bottom,
    };
  });
}

test("SIDEBAR: menos espacio negocio activo → usuario, más gap entre ítems y todo entra a 800 de alto", async ({ page }) => {
  await mockSession(page);
  await page.goto("/negocios");
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("button", { name: "Espacio de Trabajo: saas de reservas", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Panel owner" })).toBeVisible();
  const m = await measure(page);

  expect(m.businessToAccount).toBeLessThan(BEFORE.businessToAccount);
  // Parecido al espacio entre la pill de usuario y la de créditos.
  expect(Math.abs(m.businessToAccount - m.accountToCredits)).toBeLessThanOrEqual(2);
  for (const gap of m.menuGaps) expect(gap).toBeGreaterThan(BEFORE.menuGap);
  for (const height of m.itemHeights) expect(height).toBeGreaterThanOrEqual(44);
  expect(m.dividerToLeadtita).toBeGreaterThan(BEFORE.dividerToLeadtita);
  // Sin scroll a 800 de alto (con Panel owner visible).
  expect(m.panelOverflow).toBe(0);
  expect(m.lastBottom).toBeLessThanOrEqual(800);
});

test("SIDEBAR: colapsado mantiene el gap y entra sin scroll", async ({ page }) => {
  await mockSession(page);
  await page.goto("/negocios");
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("link", { name: "Panel owner" })).toBeVisible();
  await nav.getByRole("button", { name: "Colapsar menú lateral" }).click();
  await expect(nav).toHaveAttribute("data-collapsed", "true");
  const m = await measure(page);
  for (const gap of m.menuGaps) expect(gap).toBeGreaterThan(BEFORE.menuGap);
  expect(m.panelOverflow).toBe(0);
  expect(m.lastBottom).toBeLessThanOrEqual(800);
});
