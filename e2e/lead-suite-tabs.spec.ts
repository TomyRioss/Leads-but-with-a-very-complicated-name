import { expect, test } from "@playwright/test";

// /lead-suite con la API simulada: nada llega al servidor real (datos de producción).
const user = { id: "ls-tabs-e2e", email: "tabs@example.com", name: "LS", credits: 120, role: "user", access: "ok", trialEndsAt: "" };

test("LEAD SUITE DASHBOARD: pestañas Resumen primero y Contactados", async ({ page }) => {
  await page.addInitScript((email) => { try { localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"); } catch { /* sin storage */ } }, user.email);
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/lead-suite/dashboard**", (route) => route.fulfill({ status: 503, json: { error: "x" } }));

  await page.goto("/lead-suite");
  await expect(page.getByRole("heading", { level: 1, name: "Lead Suite" })).toHaveClass(/sr-only/);
  await expect(page.getByText("Registra a quién le escribiste")).toHaveCount(0);
  const tabs = page.getByRole("tablist").getByRole("tab");
  await expect(tabs).toHaveText(["Resumen", "Contactados", "Mis leads", "Reporte semanal"]);
  // Sin ?tab sigue abriendo Contactados (antes "Resumen").
  await expect(page.getByRole("tab", { name: "Contactados" })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("tab", { name: "Resumen" }).click();
  await expect(page).toHaveURL(/[?&]tab=metrics/);
  await expect(page.getByRole("tab", { name: "Resumen" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Métricas" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/lead-suite-sin-titulo.png" });
});
