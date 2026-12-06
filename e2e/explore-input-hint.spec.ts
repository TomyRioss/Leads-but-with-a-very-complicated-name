import { expect, test } from "@playwright/test";

// No envía el formulario: POST /api/explore/start escribiría en producción.
const form = (page: import("@playwright/test").Page) => page.locator("form").filter({ has: page.locator("button[type=submit]") }).first();

test("explorar: botón deshabilitado con hint y se habilita al escribir sitio o texto", async ({ page }) => {
  await page.goto("/");
  const box = form(page);
  const submit = box.locator("button[type=submit]");
  const web = box.locator("input[type=text]");
  await expect(submit).toBeDisabled();
  await expect(page.locator("#explore-hint")).toContainText("loruppa.com");

  await web.click();
  await web.pressSequentially("loruppa.com", { delay: 15 });
  await expect(submit).toBeEnabled();
  await expect(page.locator("#explore-hint")).toHaveCount(0);

  await box.getByRole("button", { name: "Texto" }).click();
  await expect(submit).toBeDisabled();
  await expect(page.locator("#explore-hint")).toContainText(/3 letras/);
  await box.locator("textarea").click();
  await box.locator("textarea").pressSequentially("Vendo pan artesanal", { delay: 15 });
  await expect(submit).toBeEnabled();
  await page.screenshot({ path: "test-results/explore-input-hint-enabled.png" });
});

test("explorar: sitio escrito antes de hidratar habilita el botón sin otra tecla", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/_next\/static\/.*\.js/, async (route) => { await gate; await route.continue(); });
  await page.goto("/", { waitUntil: "commit" });
  const box = form(page);
  const web = box.locator("input[type=text]");
  await web.waitFor({ state: "visible" });
  await web.click();
  await web.pressSequentially("loruppa.com", { delay: 10 });
  await expect(box.locator("button[type=submit]")).toBeDisabled();
  await page.screenshot({ path: "test-results/explore-input-hint-disabled.png" });
  release();
  await expect(box.locator("button[type=submit]")).toBeEnabled();
  await expect(web).toHaveValue("loruppa.com");
});
