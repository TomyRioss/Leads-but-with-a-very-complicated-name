import { expect, test, type Page, type Route } from "@playwright/test";

// SIDEBAR LEADS (Leadtita > Lead Suite > Leads): al cambiar de sub-tab (Guardados / Recientes / Contactados) nunca se ven leads de otro tab
// y una respuesta vieja que llega tarde no pisa la del tab activo. Sesión y API simuladas con demora: nada toca PocketBase.
// Las demoras (recent 2.5 s, contacted 4 s) superan lo que tarda Playwright en cargar la página: el panel precarga las otras sub-tabs al abrirse y, con demoras cortas, ya estarían en caché al hacer clic.

const user = { id: "tabswitch-e2e", email: "tabswitch@example.com", name: "Tab", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const A = "bizAAAAAAAAAAAA";
const business = { id: A, name: "Alfa", domain: "alfa.com", summary: "", location: "Colombia", country: "Colombia", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };
const lead = (id: string, name: string) => ({ id, name, category: "Bar", city: "Cali", saved: false });
const BY_VIEW: Record<string, { delay: number; items: ReturnType<typeof lead>[] }> = {
  saved: { delay: 100, items: [lead("s1", "Lead Guardado Uno")] },
  recent: { delay: 2500, items: [lead("r1", "Lead Reciente Uno")] },
  contacted: { delay: 4000, items: [lead("c1", "Lead Contactado Uno")] },
};

async function mockApi(page: Page) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "1");
  }, user);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (request.method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [business], activeId: A });
    if (pathname === "/api/integrations/whatsapp/status") return json(route, { configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json(route, { configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (pathname === "/api/leadtita/conversations") return json(route, { conversations: [] });
    if (pathname === "/api/lead-suite/leads") {
      const entry = BY_VIEW[url.searchParams.get("view") ?? ""];
      if (!entry) return json(route, { items: [], businessId: A });
      await new Promise((resolve) => setTimeout(resolve, entry.delay));
      return json(route, { items: entry.items, businessId: A }).catch(() => undefined);
    }
    return json(route, {}, 404);
  });
}

test("SIDEBAR LEADS: al cambiar de sub-tab no se muestran leads del tab anterior y la respuesta tardía de otro tab no pisa al activo", async ({ page }) => {
  await mockApi(page);
  await page.goto("/leadtita");
  const sidebar = page.locator("#leads-sidebar");
  const list = sidebar.locator(".leads-sidebar__list");
  await expect(list).toContainText("Lead Guardado Uno");

  // Guardados -> Recientes (respuesta lenta): nunca el lead guardado en Recientes; muestra carga hasta que llega la propia.
  await sidebar.getByRole("tab", { name: "Recientes" }).click();
  await expect(list).not.toContainText("Lead Guardado Uno");
  await expect(list.getByRole("status")).toBeVisible();
  await expect(list).toContainText("Lead Reciente Uno");

  // Recientes -> Contactados (muy lenta) -> Guardados enseguida: la respuesta tardía de Contactados no pisa a Guardados.
  await sidebar.getByRole("tab", { name: "Contactados" }).click();
  await expect(list).not.toContainText("Lead Reciente Uno");
  await expect(list.getByRole("status")).toBeVisible();
  await sidebar.getByRole("tab", { name: "Guardados" }).click();
  await expect(list).not.toContainText("Lead Reciente Uno");
  await expect(list).toContainText("Lead Guardado Uno");
  await page.waitForTimeout(BY_VIEW.contacted.delay + 300);
  await expect(list).toContainText("Lead Guardado Uno");
  await expect(list).not.toContainText("Lead Contactado Uno");
});
