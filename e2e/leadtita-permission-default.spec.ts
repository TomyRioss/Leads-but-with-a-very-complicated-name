import { expect, test, type Page } from "@playwright/test";

const user = { id: "perm-default-e2e", email: "perm-default@example.com", name: "Permisos", credits: 50, role: "user", access: "ok", trialEndsAt: "" };

// stored === undefined: the user never chose a mode (no key in localStorage).
async function openChat(page: Page, stored?: string) {
  const calls: Record<string, unknown>[] = [];
  await page.addInitScript(({ userId, stored }) => {
    localStorage.setItem("leadta:leadtita-history-owner", userId);
    localStorage.setItem("leadta:channel-setup-hidden", "1");
    if (stored !== undefined) localStorage.setItem("leadta:leadtita-permission", stored);
  }, { userId: user.id, stored });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (pathname === "/api/lead-suite/chat" && method === "POST") {
      calls.push(request.postDataJSON() as Record<string, unknown>);
      return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: `event: complete\ndata: ${JSON.stringify({ reply: "Listo." })}\n\n` });
    }
    if (pathname.startsWith("/api/leadtita/conversations")) return json(method === "GET" ? { conversations: [] } : { ok: true });
    if (method !== "GET") return json({ error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json({ user });
    if (pathname === "/api/subscriptions") return json({ subscription: null });
    if (pathname === "/api/businesses") return json({ businesses: [{ id: "b12345678901234", name: "Mi negocio", domain: "example.com" }], activeId: "b12345678901234" });
    if (pathname === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 100, queued: 0 });
    if (pathname === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "perm-default@example.com", files: [], features: { drive: true, gmail: true } });
    if (["/api/lead-suite/leads", "/api/lead-suite/chat/message-models", "/api/scheduled"].includes(pathname)) return json({ items: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  return calls;
}

async function sendHello(page: Page, calls: Record<string, unknown>[]) {
  await page.getByRole("textbox", { name: "Mensaje" }).fill("Hola");
  await page.getByRole("textbox", { name: "Mensaje" }).press("Enter");
  await expect.poll(() => calls.length).toBe(1);
}

test("sin preferencia guardada el modo de permisos es Omitir", async ({ page }) => {
  const calls = await openChat(page);
  const control = page.getByRole("button", { name: /^Permisos:/ });
  await expect(control).toContainText("Omitir");
  await control.click();
  await expect(page.getByRole("menuitem", { name: /Omitir/ })).toHaveAttribute("aria-current", "true");
  await page.screenshot({ path: "test-results/leadtita-permission-default.png" });
  await page.keyboard.press("Escape");
  await sendHello(page, calls);
  expect(calls[0].permission).toBe("skip");
  // The default is not persisted until the user picks a mode.
  expect(await page.evaluate(() => localStorage.getItem("leadta:leadtita-permission"))).toBeNull();
});

test("respeta la preferencia guardada Preguntar", async ({ page }) => {
  const calls = await openChat(page, "ask");
  await expect(page.getByRole("button", { name: /^Permisos:/ })).toContainText("Preguntar");
  await sendHello(page, calls);
  expect(calls[0].permission).toBe("ask");
});

test("respeta la preferencia guardada Omitir", async ({ page }) => {
  const calls = await openChat(page, "skip");
  await expect(page.getByRole("button", { name: /^Permisos:/ })).toContainText("Omitir");
  await sendHello(page, calls);
  expect(calls[0].permission).toBe("skip");
});
