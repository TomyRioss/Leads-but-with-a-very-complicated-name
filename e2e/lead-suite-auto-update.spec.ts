import { expect, test, type Page } from "@playwright/test";

// "Actualización Automática" en Contactados, con la API simulada: nada llega al servidor real (datos de producción).
const user = { id: "ls-auto-e2e", email: "auto@example.com", name: "LS", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const metrics = { range: { from: daysAgo(30), to: daysAgo(0) }, totalContactedLeads: 12, contactsInRange: 18, leadsContactedInRange: 12, byChannel: { whatsapp: 10, email: 6, phone: 2, instagram: 0, linkedin: 0, in_person: 0, other: 0 }, byStatus: { not_contacted: 0, contacted: 7, replied: 3, meeting: 1, won: 1, lost: 0 }, byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0.42, pendingFollowUps: [] };
const contacts = [1, 2, 3].map((i) => ({ id: `c${i}`, leadId: `l${i}`, leadName: `Café ${i}`, channel: "whatsapp", message: "Hola, ¿les interesa una demo?", status: i === 2 ? "replied" : "contacted", notes: "", contactedAt: daysAgo(i), created: daysAgo(i) }));

async function mockLeadSuite(page: Page, pref: { enabled: boolean; available: boolean }) {
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, user.email);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/lead-suite/dashboard**", (route) => route.fulfill({ json: { metrics, recentContacts: contacts, latestReport: null } }));
  const saves: unknown[] = [];
  await page.route("**/api/lead-suite/auto-update", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { enabled: boolean };
      saves.push(body);
      return route.fulfill({ json: { enabled: body.enabled, available: true } });
    }
    return route.fulfill({ json: pref });
  });
  return saves;
}

test("ACTUALIZACIÓN AUTOMÁTICA DE CONTACTADOS: el toggle se ve, cambia y guarda", async ({ page }) => {
  const saves = await mockLeadSuite(page, { enabled: false, available: true });
  await page.goto("/lead-suite");
  const toggle = page.getByRole("switch", { name: "Actualización Automática" });
  await expect(toggle).toBeVisible();
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();

  const request = page.waitForRequest((req) => req.url().includes("/api/lead-suite/auto-update") && req.method() === "PUT");
  await toggle.check({ force: true });
  expect((await request).postDataJSON()).toEqual({ enabled: true });
  await expect(toggle).toBeChecked();

  await toggle.uncheck({ force: true });
  await expect(toggle).not.toBeChecked();
  expect(saves).toEqual([{ enabled: true }, { enabled: false }]);
});

test("ACTUALIZACIÓN AUTOMÁTICA DE CONTACTADOS: error al guardar vuelve al estado anterior", async ({ page }) => {
  await mockLeadSuite(page, { enabled: true, available: true });
  await page.route("**/api/lead-suite/auto-update", (route) => route.request().method() === "PUT"
    ? route.fulfill({ status: 502, json: { error: "x" } })
    : route.fulfill({ json: { enabled: true, available: true } }));
  await page.goto("/lead-suite");
  const toggle = page.getByRole("switch", { name: "Actualización Automática" });
  await expect(toggle).toBeChecked();
  await toggle.uncheck({ force: true });
  await expect(page.getByRole("alert").filter({ hasText: "No pudimos guardar el cambio" })).toBeVisible();
  await expect(toggle).toBeChecked();
});

test("ACTUALIZACIÓN AUTOMÁTICA DE CONTACTADOS: sin migración queda deshabilitado", async ({ page }) => {
  await mockLeadSuite(page, { enabled: false, available: false });
  await page.goto("/lead-suite");
  await expect(page.getByRole("switch", { name: "Actualización Automática" })).toBeDisabled();
  await expect(page.getByText("La actualización automática todavía no está disponible.")).toBeVisible();
});

test("ACTUALIZACIÓN AUTOMÁTICA DE CONTACTADOS: label en verde de marca con icono de WhatsApp (también deshabilitado)", async ({ page }) => {
  await mockLeadSuite(page, { enabled: false, available: false });
  await page.goto("/lead-suite");
  const label = page.getByTestId("auto-update").locator("label");
  await expect(label.locator("svg")).toBeVisible();
  const lime = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--lime").trim());
  expect(lime).toBe("#c9e94f");
  await expect(label.locator("span.rounded-full")).toHaveCSS("background-color", "rgb(201, 233, 79)");
  await expect(label.locator("span.rounded-full")).toHaveCSS("color", "rgb(32, 35, 32)");
});

test("ACTUALIZACIÓN AUTOMÁTICA DE CONTACTADOS: el cron sin secret responde 401", async ({ request }) => {
  const response = await request.get("/api/lead-suite/contacts-auto-update");
  expect(response.status()).toBe(401);
  const pref = await request.put("/api/lead-suite/auto-update", { data: { enabled: true } });
  expect(pref.status()).toBe(401);
});
