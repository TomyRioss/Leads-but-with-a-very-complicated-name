import { expect, test } from "@playwright/test";

// PANTALLA DE CARGA: app/[locale]/loading.tsx renderiza <LoadingScreen> como fallback de Suspense en el HTML inicial.
// Sin JavaScript no corre el script que cambia el fallback por el contenido, así que el fallback queda visible y estable.
// Solo lectura: ningún request escribe en PocketBase.
test.use({ javaScriptEnabled: false });

for (const [route, label] of [["/pricing", "Cargando"], ["/en/pricing", "Loading"]] as const) {
  test(`PANTALLA DE CARGA: ${route} muestra logo, spinner y role=status`, async ({ page }) => {
    await page.goto(route);
    const screen = page.getByRole("status").filter({ hasText: label });
    await expect(screen).toBeVisible();
    await expect(screen).toContainText("Leadta.");
    // Retraso de 600 ms: las cargas cortas nunca la muestran; tras el retraso y el fade queda opaca.
    await expect(screen).toHaveCSS("animation-delay", "0.6s");
    await expect(screen).toHaveCSS("opacity", "1", { timeout: 5000 });
    expect(await screen.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(23, 25, 24)");
    await page.screenshot({ path: `test-results/loading-screen${route.replace(/\//g, "-")}.png` });
  });
}
