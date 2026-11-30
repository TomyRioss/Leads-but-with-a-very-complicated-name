import { expect, test } from "@playwright/test";

const errorText = "No se pudo completar el acceso con Google. Intenta nuevamente.";

// A duplicate Google callback lands on /login?authError=google after the first run already set the session.
test("INICIAR SESIÓN CON GOOGLE: callback duplicado con sesión no muestra el error", async ({ page }) => {
  const user = { id: "u1", email: "test@leadta.app", credits: 50, role: "user" };
  await page.route("**/api/auth/me", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500)); // slow session check: the error must not flash meanwhile
    await route.fulfill({ json: { user } });
  });
  await page.route("**/api/onboarding/pending", (route) => route.fulfill({ json: {} }));
  // The fake session is only mocked in the browser: stub the app page so the redirect target loads.
  await page.route("**/leadtita", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>app</title>" }));
  // Record any render of the error, however brief (the flag lives in the test, so it survives the redirect).
  let sawError = false;
  await page.exposeFunction("reportGoogleError", () => { sawError = true; });
  await page.addInitScript((text) => {
    new MutationObserver(() => {
      if (document.querySelector(".auth-error")?.textContent?.includes(text)) void (window as unknown as { reportGoogleError: () => void }).reportGoogleError();
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, errorText);

  await page.goto("/login?authError=google");
  await expect(page.getByRole("heading", { name: "Ingresa a Leadta" })).toBeVisible();
  // Poll instead of waitForURL: an aborted prefetch of /leadtita makes waitForURL fail.
  await expect.poll(() => page.url(), { timeout: 20_000 }).toMatch(/\/leadtita$/);
  expect(sawError).toBe(false);
});

test("INICIAR SESIÓN CON GOOGLE: fallo real sin sesión muestra el error", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: { user: null } }));
  await page.goto("/login?authError=google");
  await expect(page.getByText(errorText)).toBeVisible();
});
