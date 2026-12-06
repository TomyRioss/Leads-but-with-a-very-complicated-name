import { expect, test } from "@playwright/test";

test("VER LANDING", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("HERO DE LANDING PROMETE 25 CLIENTES POTENCIALES", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("25 clientes potenciales");
  await page.goto("/en");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("25 potential clients");
});

test("IR A PLANES DESDE LANDING", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("banner");
  await expect(nav.getByRole("link", { name: "Producto" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Blog" })).toHaveAttribute("href", /\/blog$/);
  await nav.getByRole("link", { name: "Precios" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await page.goto("/en");
  await expect(page.getByRole("banner").getByRole("link", { name: "Pricing" })).toBeVisible();
});

test("IR A BLOG DESDE LANDING", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: "Blog", exact: true }).click();
  await expect(page).toHaveURL(/\/blog$/);
});

test("IR A LOGIN DESDE LANDING", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("IR A REGISTRO DESDE LANDING", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Crear cuenta", exact: true }).click();
  await expect(page).toHaveURL(/\/register$/);
});

// Turnstile: el script se precarga desde el HTML y un envío temprano espera el token en vez de fallar.
test("VERIFICACIÓN DE SEGURIDAD EN LOGIN", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator('link[rel="preload"][href*="challenges.cloudflare.com/turnstile"]')).toHaveCount(1);
  await page.locator('input[type="email"]').fill("e2e-nobody@example.com");
  await page.locator("#password").fill("wrongpass1");
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  const error = page.locator(".auth-error");
  await expect(error).toHaveText("Email o contraseña incorrectos.", { timeout: 30_000 });
  await expect(error).toHaveCSS("color", "rgb(217, 45, 32)");
});

test("CAMBIAR IDIOMA", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("button", { name: /idioma|language/i }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en$/);
});

test("LINKS LEGALES DEL FOOTER", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByRole("link", { name: "Términos y condiciones" })).toHaveAttribute("href", "/terminos");
  await expect(footer.getByRole("link", { name: "Política de privacidad" })).toHaveAttribute("href", "/privacidad");
});

test("LINKS LEGALES DEL FOOTER EN INGLÉS", async ({ page }) => {
  await page.goto("/en");
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/en/terms");
  await expect(footer.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/en/privacy");
});

test("CAMBIAR IDIOMA SIN RECARGAR EL DOCUMENTO", async ({ page }) => {
  await page.goto("/en/terms");
  await page.evaluate(() => { (window as unknown as { __kept: boolean }).__kept = true; });
  await page.getByRole("banner").getByRole("button", { name: /idioma|language/i }).click();
  await page.getByRole("option", { name: /Español/ }).click();
  await expect(page).toHaveURL(/\/terminos$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Términos");
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
  await page.getByRole("banner").getByRole("button", { name: /idioma|language/i }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en\/terms$/);
});

test("VER PLANES Y PRECIOS", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.getByRole("heading", { name: "Elige tu plan mensual" })).toBeVisible();
  await expect(page.getByText("Uso aún más extendido del agente IA", { exact: true })).toBeVisible();
});

test.describe("CAMBIAR MONEDA DE PRECIOS", () => {
  test.use({ extraHTTPHeaders: { "x-vercel-ip-country": "AR" } });
  // Sin toggle: ARS principal y USD secundario siempre visibles, para cualquier país.
  test("muestra ARS y USD a la vez", async ({ page }) => {
    await page.goto("/pricing");
    await expect(page.getByText("$25.000 ARS", { exact: true })).toBeVisible();
    await expect(page.getByText("aprox. $15 USD", { exact: true })).toBeVisible();
  });
});

test("SUSCRIBIRSE A PLAN", async ({ page, request }) => {
  await page.goto("/pricing");
  await expect(page.getByRole("button", { name: "Suscribirme" }).first()).toBeVisible();
  expect((await request.post("/api/subscriptions", { data: {} })).status()).toBe(401);
});

test("LEER BLOG", async ({ page }) => {
  await page.goto("/blog");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("LEER ARTÍCULO DEL BLOG", async ({ page }) => {
  // Sin PocketBase no hay artículos: un slug inexistente debe responder 404 sin romper.
  const response = await page.goto("/blog/articulo-inexistente-e2e");
  expect(response?.status()).toBe(404);
});

test("VER TÉRMINOS", async ({ page }) => {
  expect((await page.goto("/terminos"))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("VER PRIVACIDAD", async ({ page }) => {
  expect((await page.goto("/privacidad"))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("VER TÉRMINOS Y PRIVACIDAD EN INGLÉS", async ({ page, request }) => {
  expect((await page.goto("/en/terms"))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/en\/terms$/);
  expect((await page.goto("/en/privacy"))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const [old, next] of [["/en/terminos", "/en/terms"], ["/en/privacidad", "/en/privacy"]]) {
    const response = await request.get(old, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toMatch(new RegExp(`${next}$`));
  }
});

test("PÁGINA 404", async ({ page }) => {
  expect((await page.goto("/no-existe-e2e"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Este lead se nos escapó" })).toBeVisible();
});

// Explorar: no se corre IA ni Apify (el entorno e2e usa producción). Se prueba la UI y el rechazo sin Turnstile.
test("DESCRIBIR PRODUCTO EN LANDING", async ({ page }) => {
  await page.goto("/");
  // Web es el modo por defecto; Texto sigue disponible.
  await page.getByPlaceholder("Pega tu web, ej. loruppa.com").fill("loruppa.com");
  await expect(page.getByText("Investigar con IA")).toBeVisible();
  await page.getByRole("button", { name: "Texto", exact: true }).click();
  await expect(page.getByPlaceholder("Cuéntanos sobre tu producto...")).toBeVisible();
});

test("VENDO SERVICIOS", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Vendo servicios" }).click();
  const dialog = page.getByRole("dialog", { name: "Cuéntanos sobre tu negocio" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Generar mis campañas/ })).toBeDisabled();
});

test("VENDO SERVICIOS SE CIERRA TRAS VOLVER ATRÁS", async ({ page }) => {
  // Start simulado: no crea corrida en producción. Al volver, la página se restaura con su estado y el modal debe poder cerrarse.
  await page.route("**/api/explore/start", (route) => route.fulfill({ status: 200, json: { ok: true } }));
  await page.goto("/");
  const web = page.getByRole("textbox", { name: "Tu sitio web" });
  await web.fill("loruppa.com");
  await web.press("Enter");
  await expect(page).toHaveURL(/explorar/);
  await page.goBack();
  await page.getByRole("button", { name: "Vendo servicios" }).click();
  const dialog = page.getByRole("dialog", { name: "Cuéntanos sobre tu negocio" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox").first()).toBeEnabled();
  await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("EXPLORAR SIN CORRIDA", async ({ page }) => {
  await page.goto("/explorar");
  await expect(page.getByText("Todavía no empezaste una exploración")).toBeVisible();
});

// Sin Turnstile en la landing: el input inválido se rechaza sin crear corrida (el entorno e2e usa producción).
test("API EXPLORAR RECHAZA INPUT INVÁLIDO", async ({ request }) => {
  const res = await request.post("/api/explore/start", { data: { input: { mode: "web", url: "localhost" } } });
  expect(res.status()).toBe(400);
});

test("LANDING SIN CLOUDFLARE TURNSTILE", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Vendo servicios" })).toBeVisible();
  await expect(page.locator('iframe[src*="challenges.cloudflare.com"], script[src*="challenges.cloudflare.com"], .turnstile-field')).toHaveCount(0);
});

test("CORREGIR DATOS DEL PASO 1", async ({ request }) => {
  // Sin cookie de corrida no se escribe nada (el entorno e2e usa producción).
  const res = await request.patch("/api/explore", { data: { summary: "Prueba", location: "Argentina" } });
  expect(res.status()).toBe(404);
});

test("TEMA OSCURO SOBREVIVE AL CAMBIO DE IDIOMA", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.addInitScript(() => localStorage.setItem("leadta-theme", "dark"));
  await page.goto("/pricing");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Cambiar idioma a inglés" }).first().click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en\/pricing$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(errors.filter((e) => e.includes("script tag"))).toEqual([]);
});
