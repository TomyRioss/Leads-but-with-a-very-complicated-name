import { expect, test, type Page, type Route } from "@playwright/test";

// Edición manual de país en /explorar paso 1 ("¿Los datos están mal?"). Todo /api/* se simula en el navegador:
// ningún request llega a PocketBase (producción) ni corre IA.

const product = { name: "Loruppa", domain: "loruppa.com", summary: "Catálogo digital para comercios.", location: "Colombia", country: "Colombia" };
const competitors = { headline: "Catálogo digital sin código", valueProps: ["Se arma en minutos"], buyerSearches: ["menú digital"], competitors: [{ name: "Wix", domain: "wix.com", scope: "international" }] };
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });

async function mockExplore(page: Page) {
  let saved = false;
  const state = { regenerated: false };
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !message.text().includes("401")) consoleErrors.push(message.text()); });
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/explore" && request.method() === "PATCH") {
      saved = true;
      const body = request.postDataJSON() as { summary: string; location: string };
      return json(route, { product: { ...product, summary: body.summary, location: body.location, country: "Argentina" }, reset: true });
    }
    if (pathname === "/api/explore") {
      const base = { token: "", input: { mode: "web", url: "https://loruppa.com" }, campaignId: "", campaigns: null, leads: null, proposals: null };
      return json(route, saved
        ? { ...base, product: { ...product, location: "Argentina", country: "Argentina" }, competitors: state.regenerated ? competitors : null }
        : { ...base, product, competitors });
    }
    if (pathname === "/api/explore/competitors") {
      state.regenerated = true;
      return route.fulfill({ status: 200, contentType: "application/x-ndjson", body: `${JSON.stringify({ data: competitors })}\n` });
    }
    if (pathname === "/api/explore/claim") return json(route, { error: "unauthorized" }, 401);
    if (pathname === "/api/auth/me") return json(route, { user: null }, 401);
    return json(route, {});
  });
  return { consoleErrors, state };
}

test("EDITAR PAÍS PASO 1: guardar Argentina no deja la pantalla en blanco y recarga con el paso 2 resuelto", async ({ page }) => {
  const { consoleErrors: errors, state } = await mockExplore(page);
  await page.goto("/explorar");
  await expect(page.getByRole("button", { name: "¿Los datos están mal?" })).toBeVisible();

  await page.getByRole("button", { name: "¿Los datos están mal?" }).click();
  await page.getByLabel("Ubicación").fill("Argentina");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();

  // Guardar arranca la regeneración del paso 2 sin esperar "Continuar": el main nunca queda vacío y termina con los competidores.
  await expect(page.getByTitle("Argentina")).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Tu producto y tus competidores");
  await expect(main.getByText("Catálogo digital sin código")).toBeVisible();

  // Recarga con el paso 2 vacío (el servidor lo vació al guardar): nunca un área en blanco. Con avance manual (dev) espera "Continuar".
  state.regenerated = false;
  await page.reload();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Tu producto y tus competidores");
  const waiting = main.getByText("Este paso espera. Toca Continuar para generarlo.");
  await expect(waiting.or(main.getByText("Catálogo digital sin código")).or(main.getByText("Analizando a tus competidores…"))).toBeVisible();
  const next = page.getByRole("button", { name: "Continuar" });
  if (await waiting.isVisible()) await next.click();
  await expect(main.getByText("Catálogo digital sin código")).toBeVisible();
  await expect(page.getByText("Analizando a tus competidores…")).toHaveCount(0);
  expect(errors).toEqual([]);
});
