import { expect, test, type Page } from "@playwright/test";

// Errores de Leadtita en rojo (#b42318 en claro, #ff8f84 en oscuro; AA). API simulada: ningun request toca PocketBase ni el worker.
const user = { id: "err-red-e2e", email: "err-red@example.com", name: "Err", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const batchId = "batch1";
const ids = ["aaaaaaaaaaaaaa1", "aaaaaaaaaaaaaa2"];
const apiLeads = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, category: "Cafetería", address: "Calle 1", location: "Calle 1", phone: "+541143129229", email: "", website: "", saved: false, whatsapp_status: "none" }));
const preview = ids.map((id, index) => ({ id, name: `Cafetería ${index + 1}`, phone: "+541143129229", whatsapp: "", email: "", socialProfiles: "" }));
const messages = [
  { id: 1, role: "user", content: "Buscame cafeterías", at: 1 },
  { id: 2, role: "assistant", content: "Listo.", at: 2, actions: [{ type: "batch_result", kind: "search", batchId, count: 2, charged: 0, tags: [], preview }] },
];
const SHOTS = process.env.ERR_SHOTS_DIR;

const channels = (rgb: string) => (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
const expectRed = (rgb: string, theme: "light" | "dark") => {
  const [r, g, b] = channels(rgb);
  expect(r, rgb).toBeGreaterThan(g + 60);
  expect(r, rgb).toBeGreaterThan(b + 60);
  if (theme === "light") expect([r, g, b]).toEqual([180, 35, 24]);
};

async function mockApi(page: Page, theme: "light" | "dark", replaced: { replaced: number; remaining: number }) {
  await page.addInitScript(({ user, messages, theme }) => {
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    localStorage.setItem("leadta-theme", theme);
    localStorage.setItem(`leadta:leadtita-history:${user.id}`, JSON.stringify({ activeId: "conv1", conversations: [{ id: "conv1", title: "Err", updatedAt: Date.now(), messages }] }));
  }, { user, messages, theme });
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (request.method() === "POST") {
      if (pathname === "/api/lead-suite/leads/whatsapp") return json(replaced);
      if (pathname === "/api/lead-suite/chat") return json({ error: "boom" }, 500);
      if (pathname.startsWith("/api/leadtita/conversations")) return json({ ok: true });
      return json({ error: "blocked_in_e2e" }, 403);
    }
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [], activeId: "" });
    if (pathname === "/api/leads") return json({ leads: apiLeads });
    if (pathname === "/api/leadtita/conversations") return json({ conversations: [{ id: "conv1", title: "Err", updatedAt: 1 }] });
    if (pathname === "/api/lead-suite/leads" || pathname === "/api/lead-suite/chat/message-models" || pathname === "/api/scheduled") return json({ items: [] });
    return json({}, 404);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`LEADTITA ERRORES EN ROJO: no encontró leads con WhatsApp para reponer (${theme})`, async ({ page }) => {
    await mockApi(page, theme, { replaced: 0, remaining: 2 });
    await page.goto("/leadtita");
    const card = page.locator(".ls-chat__result").first();
    await card.getByRole("button", { name: /Reponer/ }).click();
    const status = card.locator(".ls-chat__result-status");
    await expect(status).toContainText("No encontré leads nuevos con WhatsApp para reponer");
    await expect(status).toHaveClass(/ls-chat__result-status--error/);
    expectRed(await status.evaluate((el) => getComputedStyle(el).color), theme);
    if (SHOTS) await card.screenshot({ path: `${SHOTS}/replace-none-${theme}.png` });
  });
}

test("LEADTITA ERRORES EN ROJO: reponer con resultado exitoso no queda en rojo", async ({ page }) => {
  await mockApi(page, "light", { replaced: 2, remaining: 0 });
  await page.goto("/leadtita");
  const card = page.locator(".ls-chat__result").first();
  await card.getByRole("button", { name: /Reponer/ }).click();
  const status = card.locator(".ls-chat__result-status");
  await expect(status).toContainText("Repuse 2 leads");
  await expect(status).not.toHaveClass(/ls-chat__result-status--error/);
  expect(await status.evaluate((el) => getComputedStyle(el).color)).not.toBe("rgb(180, 35, 24)");
});

test("LEADTITA ERRORES EN ROJO: falla al enviar un mensaje", async ({ page }) => {
  await mockApi(page, "light", { replaced: 0, remaining: 0 });
  await page.goto("/leadtita");
  const input = page.getByRole("textbox", { name: "Mensaje" });
  await input.fill("Hola");
  await input.press("Enter");
  const error = page.locator(".ls-chat__error").first();
  await expect(error).toBeVisible();
  expectRed(await error.evaluate((el) => getComputedStyle(el).color), "light");
  expectRed(await error.evaluate((el) => getComputedStyle(el).borderTopColor), "light");
  if (SHOTS) await error.screenshot({ path: `${SHOTS}/send-error-light.png` });
});
