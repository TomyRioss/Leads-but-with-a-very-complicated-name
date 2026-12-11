import { expect, test } from "@playwright/test";

// /explorar con la API simulada en el navegador: no crea corridas en PocketBase ni gasta IA.
// Cubre el paso de competidores (y su reintento) en los 3 modos de entrada: Web, Texto y Vendo servicios.
const INPUTS = {
  web: { mode: "web", url: "https://loruppa.com" },
  text: { mode: "text", description: "Vendo software de gestión para peluquerías de Buenos Aires" },
  services: { mode: "services", offer: "Diseño de logos", idealCustomer: "Cafeterías nuevas", markets: "Argentina" },
} as const;

for (const [name, input] of Object.entries(INPUTS)) {
  test(`EXPLORAR 5 PASOS: competidores con error y reintento (${name})`, async ({ page }) => {
    await page.addInitScript((runInput) => {
      const product = { name: "Demo", domain: "", summary: "Producto de prueba para negocios locales.", location: "Argentina", country: "Argentina" };
      const run = { token: "", input: runInput, campaignId: "", product, competitors: null, campaigns: null, leads: null, proposals: null };
      const competitors = {
        headline: "Gestión para negocios",
        valueProps: ["Uno", "Dos", "Tres"],
        buyerSearches: ["a", "b", "c"],
        competitors: [{ name: "Rival", domain: "rival.com", scope: "local" }],
      };
      const stream = (message: unknown) => new Response(`${JSON.stringify(message)}\n`);
      let attempts = 0;
      const original = window.fetch.bind(window);
      window.fetch = async (request, init) => {
        const url = typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
        const path = new URL(url, location.origin).pathname;
        if (path === "/api/explore") return new Response(JSON.stringify(run), { headers: { "Content-Type": "application/json" } });
        if (path === "/api/explore/competitors") {
          attempts += 1;
          return stream(attempts === 1 ? { error: "step_timeout" } : { data: competitors });
        }
        if (path.startsWith("/api/explore/")) return new Promise<Response>(() => {}); // pasos siguientes: quedan corriendo
        return original(request, init);
      };
    }, input);

    await page.goto("/explorar");
    const manual = ((await (await page.request.get("/api/status")).json()) as { environment?: string }).environment === "dev";
    if (manual) await page.getByRole("button", { name: "Continuar", exact: true }).click({ timeout: 15000 });
    const alert = page.getByRole("alert").filter({ hasText: "Reintentar" });
    await expect(alert).toContainText("Este paso tardó más de lo esperado", { timeout: 15000 });
    await expect(page.getByText("step_timeout")).toHaveCount(0);

    await alert.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.getByRole("button", { name: "Ver detalle de Rival" })).toBeVisible({ timeout: 10000 });
  });
}
