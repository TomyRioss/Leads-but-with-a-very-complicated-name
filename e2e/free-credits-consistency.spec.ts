import { expect, test } from "@playwright/test";

// Beneficio de registro real: 50 créditos (signupCredits en app/api/auth/register/route.ts).
const cases = [
  { name: "es", home: "/", register: "/register", text: /50 créditos gratis/ },
  { name: "en", home: "/en", register: "/en/register", text: /50 free credits/ },
];

for (const c of cases) {
  test(`CRÉDITOS GRATIS COHERENTES (${c.name})`, async ({ page }) => {
    await page.goto(c.home);
    await expect(page.getByText(c.text).first()).toBeVisible();
    await expect(page.getByText(/\$10 USD/)).toHaveCount(0);
    await page.screenshot({ path: `test-results/free-credits-home-${c.name}.png` });
    await page.goto(c.register);
    await expect(page.getByText(c.text).first()).toBeVisible();
    await page.screenshot({ path: `test-results/free-credits-register-${c.name}.png` });
  });
}
