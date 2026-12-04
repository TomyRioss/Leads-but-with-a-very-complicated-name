import { expect, test } from "@playwright/test";

// Tras reclamar en /explorar el servidor deja activo el negocio nuevo, pero la caché de negocios del navegador (sessionStorage) queda con el anterior:
// /propuestas no debe quedarse cargando para siempre, tiene que refrescar la caché y mostrar las propuestas del negocio nuevo.
// Todo /api/* se simula en el navegador: ningún request llega a PocketBase.
const user = { id: "psb-e2e", email: "psb@example.com", name: "PSB", credits: 120, role: "user", access: "ok", trialEndsAt: "" };
const mkBusiness = (id: string, name: string) => ({ id, name, domain: `${name.toLowerCase()}.app`, summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" });
const proposal = { id: "p1", businessId: "new", campaignId: "", leadId: "l1", leadName: "Café Uno", channel: "whatsapp", to: "573000000001", subject: "", body: "Hola desde Genea", status: "draft", error: "", sentAt: "", created: "2026-11-24T10:00:00.000Z" };
const item = { key: "proposal:p1", kind: "proposal", source: "proposal", id: "p1", channel: "whatsapp", leadName: "Café Uno", to: "573000000001", subject: "", body: "Hola desde Genea", status: "draft", error: "", sendAt: "", sentAt: "", date: proposal.created };

test("VER MIS PROPUESTAS: caché con negocio viejo tras reclamar en /explorar no deja la pantalla cargando", async ({ page }) => {
  await page.addInitScript(([email, cached]) => {
    localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1");
    sessionStorage.setItem("leadta.businesses", JSON.stringify({ businesses: [cached], activeId: "old" }));
  }, [user.email, mkBusiness("old", "Viejo")] as const);
  await page.route(/\/api\//, (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
  await page.route("**/api/subscriptions", (route) => route.fulfill({ json: { subscription: null } }));
  // La primera lista (sidebar al cargar la página) todavía dice "old"; el reclamo ya cambió el activo en el servidor: las siguientes dicen "new".
  let businessCalls = 0;
  await page.route(/\/api\/businesses(\?|$)/, (route) => route.fulfill({ json: { businesses: [mkBusiness("old", "Viejo"), mkBusiness("new", "Genea")], activeId: businessCalls++ === 0 ? "old" : "new" } }));
  await page.route(/\/api\/proposals(\?|$)/, (route) => route.fulfill({ json: { businessId: "new", proposals: [proposal], items: [item], totalItems: 1, nextCursor: null } }));

  await page.goto("/propuestas");
  await expect(page.getByRole("list", { name: "Propuestas" }).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByText("Cargando tus propuestas")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Mensaje", exact: true })).toHaveValue("Hola desde Genea");
});
