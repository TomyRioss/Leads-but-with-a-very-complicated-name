import { expect, test, type Page } from "@playwright/test";

// Contadores de uso del chat (WhatsApp, Gmail, Mensajes IA): una sola fila y "Programados" debajo, a la izquierda.
// Sesión y API simuladas en el navegador: nada toca PocketBase ni corre IA.
const user = { id: "meters-e2e", email: "meters@example.com", name: "Meters", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const defaultUsage = { whatsapp: { used: 0, limit: 100 }, gmail: { used: 0, limit: 40 }, ai: { used: 24, limit: 100 } };

async function openMeters(page: Page, width: number, usage = defaultUsage) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((user) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${user.email}`, "1");
    localStorage.setItem("leadta:leadtita-history-owner", user.id);
    localStorage.setItem("leadta:leadtita-leads-open", "0");
  }, user);
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/api/auth/me") return json({ user });
    if (path === "/api/lead-suite/chat/usage") return json(usage);
    if (path === "/api/subscriptions") return json({ subscription: null });
    if (path === "/api/businesses") return json({ businesses: [{ id: "b1", name: "Negocio", domain: "negocio.com" }], activeId: "b1" });
    if (path === "/api/integrations/whatsapp/status") return json({ configured: true, status: "connected", qrDataUrl: null, phone: "5491155555555", sentThisMonth: 0, monthlyLimit: 1000, queued: 0 });
    if (path === "/api/integrations/google/status") return json({ configured: true, connected: true, email: "g@example.com", files: [], features: { drive: true, gmail: true } });
    if (path === "/api/lead-suite/leads") return json({ items: [] });
    if (path === "/api/lead-suite/chat/message-models") return json({ items: [] });
    if (path === "/api/leadtita/conversations" && route.request().method() === "GET") return json({ conversations: [] });
    return json({}, 404);
  });
  await page.goto("/leadtita");
  const quotas = page.locator(".ls-chat__quotas");
  await expect(quotas.locator(".ls-chat__quota-meter")).toHaveCount(3);
  return quotas;
}

// Desktop y tablet (>=768px): diseño completo (icono + texto + barra + detalle).
for (const width of [1440, 1024]) {
  test(`CONTADORES DE USO EN UNA FILA a ${width}px`, async ({ page }) => {
    const quotas = await openMeters(page, width);
    const meters = quotas.locator(".ls-chat__quota-meter");
    await expect(meters.nth(0)).toContainText("0/100 este mes");
    await expect(meters.nth(1)).toContainText("0/40 hoy");
    await expect(meters.nth(2)).toContainText("24/100 gratis");
    const boxes = await Promise.all([0, 1, 2].map((i) => meters.nth(i).boundingBox()));
    // Misma fila: mismo top, de izquierda a derecha y sin solaparse.
    for (const box of boxes) expect(Math.abs(box!.y - boxes[0]!.y)).toBeLessThanOrEqual(1);
    expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x);
    expect(boxes[1]!.x + boxes[1]!.width).toBeLessThanOrEqual(boxes[2]!.x);
    // Los textos entran completos (sin recorte).
    for (let i = 0; i < 3; i++) {
      const clipped = await meters.nth(i).locator(".ls-chat__quota-label strong").evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(clipped).toBe(false);
    }
    // "Programados": debajo de la fila, alineado a la izquierda con el primer contador.
    const scheduled = await quotas.getByRole("button", { name: /Programados/ }).boundingBox();
    const rowBottom = Math.max(...boxes.map((box) => box!.y + box!.height));
    expect(scheduled!.y).toBeGreaterThanOrEqual(rowBottom);
    expect(Math.abs(scheduled!.x - boxes[0]!.x)).toBeLessThanOrEqual(1);
    // Sin scroll horizontal de la página.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

// Móvil (<768px): columna izquierda = chips; columna derecha = iconos del rincón y, debajo, el contador compacto con anillo de lo restante.
for (const width of [360, 390, 440]) {
  test(`MÓVIL ${width}px: chips a la izquierda y contador compacto bajo los iconos`, async ({ page }) => {
    const quotas = await openMeters(page, width, { whatsapp: { used: 650, limit: 750 }, gmail: { used: 0, limit: 750, period: "month" }, ai: { used: 24, limit: 100 } } as typeof defaultUsage);
    const meters = quotas.locator(".ls-chat__quota-meter");
    await expect(meters.nth(0).locator(".ls-chat__quota-short")).toHaveText("650/750");
    await expect(meters.nth(1).locator(".ls-chat__quota-short")).toHaveText("0/750");
    await expect(meters.nth(0).locator(".ls-chat__quota-long")).toBeHidden();
    await expect(meters.nth(0).locator(".ls-chat__quota-track")).toBeHidden();
    await expect(meters.nth(0).locator(".ls-chat__quota-detail")).toBeHidden();
    // Anillo de lo restante: 100/750 = 13%; Gmail intacto = 100%.
    const ring0 = meters.nth(0).getByRole("img", { name: "Quedan 100 de 750" });
    await expect(ring0).toBeVisible();
    await expect(ring0).toHaveCSS("--ring", "13%");
    await expect(meters.nth(1).getByRole("img", { name: "Quedan 750 de 750" })).toHaveCSS("--ring", "100%");
    await expect(meters.nth(0)).toHaveAttribute("title", /650 de 750 mensajes usados este mes/);
    const corner = (await page.locator(".ls-chat__corner").boundingBox())!;
    const scheduled = (await quotas.getByRole("button", { name: /Programados/ }).boundingBox())!;
    const channels = (await quotas.getByRole("button", { name: /Canales/ }).boundingBox())!;
    const recs = (await quotas.getByRole("button", { name: "Recomendaciones" }).boundingBox())!;
    await expect(meters.nth(2)).toBeHidden(); // el de IA no tiene lugar en móvil
    const boxes = (await Promise.all([0, 1].map((i) => meters.nth(i).boundingBox()))).map((box) => box!);
    // Columna izquierda: "Programados" centrado con los iconos; ningún chip se solapa con ellos.
    expect(Math.abs(scheduled.y + scheduled.height / 2 - (corner.y + corner.height / 2))).toBeLessThanOrEqual(3);
    const sameRow = (a: { y: number }, b: { y: number }) => Math.abs(a.y - b.y) <= 2;
    for (const chip of [scheduled, channels, recs]) {
      if (chip.y < corner.y + corner.height) expect(chip.x + chip.width).toBeLessThanOrEqual(corner.x);
    }
    expect(sameRow(channels, scheduled) || channels.y > scheduled.y).toBe(true);
    // Columna derecha: el contador queda directamente debajo de los iconos, alineado a su borde derecho, en una sola línea.
    for (const box of boxes) {
      expect(box.y).toBeGreaterThanOrEqual(corner.y + corner.height - 1);
      expect(box.y).toBeLessThanOrEqual(corner.y + corner.height + 12);
      expect(Math.abs(box.y + box.height / 2 - (boxes[0]!.y + boxes[0]!.height / 2))).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(boxes[1]!.x + boxes[1]!.width - (corner.x + corner.width))).toBeLessThanOrEqual(2);
    // Columna izquierda: ningún chip se solapa con el contador.
    const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    for (const chip of [scheduled, channels, recs]) for (const box of boxes) expect(overlaps(chip, box)).toBe(false);
    expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x);
    expect(boxes[1]!.x + boxes[1]!.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

// Plan pago: Gmail sin tope diario, contador mensual (la API devuelve period "month").
test("GMAIL EN PLAN PAGO MUESTRA CUPO MENSUAL, NO DIARIO", async ({ page }) => {
  const quotas = await openMeters(page, 1440, { ...defaultUsage, gmail: { used: 12, limit: 750, period: "month" } } as typeof defaultUsage);
  const gmail = quotas.locator(".ls-chat__quota-meter").nth(1);
  await expect(gmail).toContainText("12/750 este mes");
  await expect(gmail).not.toContainText("hoy");
  await expect(gmail.getByRole("progressbar")).toHaveAttribute("aria-label", /este mes/);
});
