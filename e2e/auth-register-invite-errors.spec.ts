import { expect, test, type Page } from "@playwright/test";

async function fillRegister(page: Page) {
  await page.route("**/api/teams/join?**", (route) => route.fulfill({ json: { valid: false } }));
  await page.goto("/register?invite=tok123");
  await page.locator(".auth-fields input[type=email]").fill("qa@example.com");
  await page.locator("input#phone").fill("+54 9 11 5555 1234");
  await page.locator("#password").fill("secret123");
  await page.locator("#password-confirm").fill("secret123");
}

test("REGISTRAR USUARIO: invitación vencida muestra el mensaje traducido, no el código", async ({ page }) => {
  await page.route("**/api/auth/register", (route) => route.fulfill({ status: 410, json: { error: "expired" } }));
  await fillRegister(page);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.locator(".auth-error")).toContainText("La invitación venció");
  await expect(page.locator(".auth-error")).not.toContainText("expired");
});

test("REGISTRAR USUARIO: respuesta no JSON muestra el error genérico, sin romper", async ({ page }) => {
  await page.route("**/api/auth/register", (route) => route.fulfill({ status: 502, contentType: "text/html", body: "<html>bad gateway</html>" }));
  await fillRegister(page);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.locator(".auth-error")).toContainText("No se pudo");
  await expect(page.locator(".auth-error")).not.toContainText("Unexpected token");
});
