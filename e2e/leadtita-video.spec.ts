import { expect, test, type Page } from "@playwright/test";

// VIDEO TUTORIAL LEADTITA: popup en la primera visita y luego solo con el botón "?".
// Sesión y API simuladas en el navegador (e2e corre contra producción); el iframe de Drive se intercepta.
const user = { id: "video-e2e", email: "video@example.com", name: "Lucía Pérez", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const FLAG = "leadta:leadtita-video-seen";

async function open(page: Page, seen: boolean) {
  await page.addInitScript(({ user, seen, flag }) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
    if (seen && !sessionStorage.getItem("video-e2e-init")) localStorage.setItem(flag, "1");
    sessionStorage.setItem("video-e2e-init", "1");
  }, { user, seen, flag: FLAG });
  await page.route(/drive\.google\.com/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>video</p>" }));
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && route.request().method() === "GET") return json({ conversations: [] });
    if (path.startsWith("/api/leadtita/conversations")) return json({ ok: true });
    return json({}, 404);
  });
  await page.goto("/leadtita");
}

const dialog = (page: Page) => page.getByTestId("leadtita-video");

test.describe("VIDEO TUTORIAL LEADTITA", () => {
  test("primera visita abre el video solo y no vuelve a abrirse al recargar", async ({ page }) => {
    await open(page, false);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).locator("iframe")).toHaveAttribute("src", /drive\.google\.com\/file\/d\/1jJSnFz5VLE1npGa9eCA1l3Vw43r4AEKP\/preview/);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    expect(await page.evaluate((flag) => localStorage.getItem(flag), FLAG)).toBe("1");
    await page.reload();
    await expect(page.locator(".ls-chat")).toBeVisible();
    await expect(dialog(page)).toBeHidden();
  });

  test('el botón "?" abre el video y se cierra con el botón cerrar', async ({ page }) => {
    await open(page, true);
    await expect(page.locator(".ls-chat")).toBeVisible();
    await expect(dialog(page)).toBeHidden();
    await page.getByRole("button", { name: "Ver video tutorial" }).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cerrar video" }).click();
    await expect(dialog(page)).toBeHidden();
  });
});
