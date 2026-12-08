import { expect, test } from "@playwright/test";

// Navegador en inglés (Accept-Language en-US): la app solo existe en español; /en y /en/* redirigen a la ruta española.
test.use({ locale: "en-US" });

test("IDIOMA: SOLO ESPAÑOL AUNQUE EL NAVEGADOR ESTE EN INGLES Y /en REDIRIGE", async ({ page, context, request }) => {
  const res = await request.get("/", { headers: { "Accept-Language": "en-US,en;q=0.9" }, maxRedirects: 0 });
  expect(res.status()).toBe(200);

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("25 clientes potenciales");

  // Una cookie NEXT_LOCALE=en vieja tampoco cambia el idioma.
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: "http://localhost:3100" }]);
  await page.goto("/pricing", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");

  // /en explícito redirige a la ruta española equivalente.
  await page.goto("/en", { waitUntil: "domcontentloaded" });
  expect(new URL(page.url()).pathname).toBe("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page.goto("/en/pricing?x=1", { waitUntil: "domcontentloaded" });
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/pricing?x=1");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});
