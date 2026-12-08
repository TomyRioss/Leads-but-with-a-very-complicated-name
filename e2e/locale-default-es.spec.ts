import { expect, test } from "@playwright/test";

// Navegador en inglés (Accept-Language en-US): sin prefijo la app sigue en español; /en explícito sigue en inglés.
test.use({ locale: "en-US" });

test("IDIOMA POR DEFECTO ES ESPAÑOL AUNQUE EL NAVEGADOR ESTE EN INGLES", async ({ page, context, request }) => {
  const res = await request.get("/", { headers: { "Accept-Language": "en-US,en;q=0.9" }, maxRedirects: 0 });
  expect(res.status()).toBe(200);

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("25 clientes potenciales");

  // Una cookie NEXT_LOCALE=en vieja tampoco redirige.
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: "http://localhost:3100" }]);
  await page.goto("/pricing", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");

  await page.goto("/en", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("25 potential clients");
});
