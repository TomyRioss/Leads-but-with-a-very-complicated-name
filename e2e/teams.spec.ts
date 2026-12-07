import { expect, test, type Page, type Route } from "@playwright/test";

// Equipos: gestión, invitaciones, tope por miembro, unirse, negocios como miembro y actividad.
// Todo /api/* se simula en el navegador: nada llega al PocketBase de producción.

const user = { id: "own-1", email: "owner@example.com", name: "Dueña", credits: 900, role: "user", kind: "owner", access: "ok", trialEndsAt: "" };
const business = { id: "b1", name: "Loruppa", domain: "loruppa.com", summary: "", location: "", country: "", headline: "", valueProps: [], buyerSearches: [], competitors: [], created: "2026-11-20T10:00:00.000Z" };

const members = () => [
  { id: "m0", userId: "own-1", name: "Dueña", email: "owner@example.com", role: "owner", monthlyCap: 0, spentThisMonth: 120, active: true, lastActiveAt: "2026-12-01T15:30:00.000Z" },
  { id: "m1", userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", monthlyCap: 200, spentThisMonth: 150, active: true, lastActiveAt: "2026-12-01T12:00:00.000Z" },
  { id: "m2", userId: "u-leo", name: "Leo Gómez", email: "leo@example.com", role: "admin", monthlyCap: 0, spentThisMonth: 40, active: true },
];
const linkInvite = { id: "i1", kind: "link", role: "seller", email: "", expiresAt: "2026-12-20T10:00:00.000Z", uses: 2 };
const activity = {
  items: [
    { id: "a1", actor: { id: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller" }, action: "lead_search", targetType: "batch", targetId: "x", credits: 25, meta: { query: "dentistas en Córdoba" }, created: "2026-12-01T12:00:00.000Z" },
    { id: "a2", actor: { id: "u-leo", name: "Leo Gómez", email: "leo@example.com", role: "admin" }, action: "message_sent_whatsapp", targetType: "lead", targetId: "y", credits: 0, meta: null, created: "2026-12-01T11:00:00.000Z" },
  ],
  page: 1,
  totalPages: 2,
  summary: { byMember: [
    { userId: "u-ana", name: "Ana Pérez", email: "ana@example.com", role: "seller", credits: 150, searches: 6, leads: 84, messages: 12, lastActiveAt: "2026-12-01T12:00:00.000Z" },
    { userId: "u-leo", name: "Leo Gómez", email: "leo@example.com", role: "admin", credits: 40, searches: 2, leads: 10, messages: 3, lastActiveAt: null },
  ] },
};

type Calls = { method: string; path: string; body: unknown; search: string }[];
type Options = {
  signedIn?: boolean; kind?: "owner" | "member"; memberships?: { businessId: string; businessName: string; role: "admin" | "seller" }[];
  teamsStatus?: number; invites?: unknown[]; join?: { status?: number; body: unknown }; activity?: unknown; inviteFail?: { status: number; error: string };
};

async function mockApi(page: Page, options: Options = {}) {
  const { signedIn = true, kind = "owner", memberships = [], teamsStatus = 200, invites = [linkInvite] } = options;
  const calls: Calls = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.addInitScript((email) => localStorage.setItem(`leadta:whatsNew:whatsapp-gmail:${email}`, "1"), user.email);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData() ? JSON.parse(request.postData() as string) : null;
    calls.push({ method: request.method(), path: url.pathname, body, search: url.search });
    const { pathname } = url;
    if (pathname === "/api/auth/me") return signedIn ? json(route, { user: { ...user, kind }, memberships }) : json(route, { user: null }, 401);
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: kind === "owner" ? [business] : [], activeId: kind === "owner" ? "b1" : memberships[0]?.businessId ?? "" });
    if (pathname === "/api/businesses/active") return json(route, { activeId: body?.businessId ?? "b1" });
    if (pathname === "/api/sales-campaigns") return json(route, { campaigns: [] });
    if (pathname === "/api/proposals") return json(route, { proposals: [] });
    if (pathname === "/api/lead-suite/dashboard") return json(route, {});
    if (pathname === "/api/teams") return teamsStatus === 200 ? json(route, { business: { id: "b1", name: "Loruppa" }, role: "owner", members: members(), invites }) : json(route, { error: "forbidden" }, teamsStatus);
    if (pathname === "/api/teams/invites" && request.method() === "POST") {
      if (options.inviteFail) return json(route, { error: options.inviteFail.error }, options.inviteFail.status);
      return json(route, { invite: body.kind === "email"
        ? { id: "i2", kind: "email", role: body.role, email: body.email, expiresAt: "2026-12-20T10:00:00.000Z", url: "http://localhost:3100/teams/join?token=tok-mail" }
        : { id: "i3", kind: "link", role: body.role, email: "", expiresAt: "2026-12-20T10:00:00.000Z", url: "http://localhost:3100/teams/join?token=tok-new" } });
    }
    if (pathname.startsWith("/api/teams/invites/") || pathname.startsWith("/api/teams/members/")) return json(route, { ok: true });
    if (pathname === "/api/teams/join" && request.method() === "GET") return options.join ? json(route, options.join.body, options.join.status ?? 200) : json(route, { business: { name: "Loruppa" }, role: "seller", valid: true, hasSession: signedIn });
    if (pathname === "/api/teams/join" && request.method() === "POST") return json(route, { businessId: "b1" });
    if (pathname === "/api/teams/activity") return json(route, options.activity ?? activity);
    return json(route, {});
  });
  return calls;
}

const rowOf = (page: Page, name: string) => page.getByRole("listitem", { name });
const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación principal" });

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("GESTIONAR EQUIPO: lista miembros, cambia el rol y quita un miembro", async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto("/teams");
    await expect(page.getByRole("heading", { name: "Equipos" })).toBeVisible();
    await expect(page.getByText("3 miembros")).toBeVisible();
    await expect(rowOf(page, "Dueña")).toContainText("Dueño");
    await expect(rowOf(page, "Dueña").getByRole("combobox")).toHaveCount(0);
    await expect(rowOf(page, "Ana Pérez").getByText("Última actividad")).toBeVisible();

    await rowOf(page, "Ana Pérez").getByRole("combobox", { name: "Rol de Ana Pérez" }).selectOption("admin");
    await expect.poll(() => calls.find((c) => c.method === "PATCH" && c.path === "/api/teams/members/m1")?.body).toEqual({ role: "admin" });

    await rowOf(page, "Leo Gómez").getByRole("button", { name: "Quitar a Leo Gómez del equipo" }).click();
    await expect(page.getByText("¿Quitar a Leo Gómez?")).toBeVisible();
    await page.getByRole("button", { name: "Sí, quitar" }).click();
    await expect(rowOf(page, "Leo Gómez")).toHaveCount(0);
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/teams/members/m2")).toBe(true);
    // El quitado no queda como "Inactivo" ni se ofrece "Reactivar": desaparece de la lista.
    await expect(page.getByText("Inactivo")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reactivar" })).toHaveCount(0);
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-desktop.png`, fullPage: true });
  });

  test("GESTIONAR EQUIPO: un vendedor ve el aviso de permiso y ningún dato", async ({ page }) => {
    await mockApi(page, { teamsStatus: 403, kind: "member", memberships: [{ businessId: "b1", businessName: "Loruppa", role: "seller" }] });
    await page.goto("/teams");
    await expect(page.getByRole("heading", { name: "Solo el dueño y los administradores gestionan el equipo" })).toBeVisible();
    await expect(page.getByText("Ana Pérez")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Crear link" })).toHaveCount(0);
  });

  test("TOPE POR MIEMBRO: edita el tope, guarda y muestra la barra de gasto", async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto("/teams");
    const ana = rowOf(page, "Ana Pérez");
    await expect(ana.getByText("150 de 200 créditos")).toBeVisible();
    await expect(ana.getByRole("progressbar", { name: "Créditos gastados este mes por Ana Pérez" })).toHaveAttribute("aria-valuenow", "150");
    await expect(rowOf(page, "Leo Gómez").getByText("Sin tope", { exact: true })).toBeVisible();
    await expect(rowOf(page, "Leo Gómez").getByRole("progressbar")).toHaveCount(0);

    const input = ana.getByRole("spinbutton", { name: "Tope mensual de Ana Pérez, en créditos" });
    await expect(ana.getByRole("button", { name: "Guardar" })).toHaveCount(0);
    await input.fill("300");
    await ana.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(() => calls.find((c) => c.method === "PATCH" && c.path === "/api/teams/members/m1")?.body).toEqual({ monthlyCap: 300 });
    await expect(ana.getByText("150 de 300 créditos")).toBeVisible();
    await expect(ana.getByRole("button", { name: "Guardar" })).toHaveCount(0);
  });

  test("INVITAR POR LINK: crea un link, lo copia y lo revoca", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const calls = await mockApi(page);
    await page.goto("/teams");
    await expect(page.getByRole("heading", { name: "Invitaciones activas" })).toBeVisible();
    await expect(page.getByText("2 usos")).toBeVisible();
    // El listado no trae la url (solo se entrega al crear): "Link activo", sin campo para copiar.
    await expect(page.getByText("Link activo.")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Link de invitación" })).toHaveCount(0);

    await page.getByRole("button", { name: "Crear link" }).click();
    await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/api/teams/invites")?.body).toEqual({ kind: "link", role: "seller" });
    const url = page.getByRole("textbox", { name: "Link de invitación" }).first();
    await expect(url).toHaveValue("http://localhost:3100/teams/join?token=tok-new");
    await expect(page.getByText("Link creado. Copialo ahora: después no se vuelve a mostrar.")).toBeVisible();
    await expect(page.getByText("0 usos")).toBeVisible();
    await page.getByRole("button", { name: "Copiar el link de invitación" }).first().click();
    await expect(page.getByText("Link copiado al portapapeles.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("http://localhost:3100/teams/join?token=tok-new");

    await page.getByRole("button", { name: "Revocar la invitación Link" }).first().click();
    await expect.poll(() => calls.some((c) => c.method === "DELETE" && c.path === "/api/teams/invites/i3")).toBe(true);
    await expect(page.getByRole("textbox", { name: "Link de invitación" })).toHaveCount(0);
  });

  test("INVITAR POR LINK: invite_limit y email_failed muestran su mensaje", async ({ page }) => {
    await mockApi(page, { inviteFail: { status: 409, error: "invite_limit" } });
    await page.goto("/teams");
    await page.getByRole("button", { name: "Crear link" }).click();
    await expect(page.getByText("Llegaste al máximo de invitaciones activas. Revocá alguna para crear otra.")).toBeVisible();
    await mockApi(page, { inviteFail: { status: 502, error: "email_failed" } });
    await page.goto("/teams");
    await page.getByLabel("Email de la persona").fill("nueva@example.com");
    await page.getByRole("button", { name: "Invitar por mail" }).click();
    await expect(page.getByText("No pudimos enviar el mail. La invitación no se creó: probá de nuevo.")).toBeVisible();
  });

  test("INVITAR POR MAIL: invita a un email con el rol elegido", async ({ page }) => {
    const calls = await mockApi(page, { invites: [] });
    await page.goto("/teams");
    await expect(page.getByText("No hay invitaciones activas")).toBeVisible();
    await page.getByLabel("Rol de la persona invitada").selectOption("admin");
    await page.getByLabel("Email de la persona").fill("nueva@example.com");
    await page.getByRole("button", { name: "Invitar por mail" }).click();
    await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/api/teams/invites")?.body).toEqual({ kind: "email", role: "admin", email: "nueva@example.com" });
    await expect(page.getByText("Invitación creada para nueva@example.com.")).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "nueva@example.com" })).toContainText("Administrador");
  });

  test("TRAZABILIDAD DEL EQUIPO: resumen por miembro, filtros, paginación y exportar", async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto("/teams");
    await page.getByRole("tab", { name: "Actividad" }).click();
    const summary = page.getByRole("table", { name: "Resumen por miembro" });
    await expect(summary.getByRole("row", { name: /Ana Pérez/ })).toContainText("150");
    await expect(summary.getByRole("row", { name: /Leo Gómez/ })).toContainText("Sin actividad");
    const log = page.getByRole("table", { name: "Actividad del equipo" });
    await expect(log.getByText("Búsqueda de leads")).toBeVisible();
    await expect(log.getByText("WhatsApp enviado")).toBeVisible();
    await expect(log.getByText("dentistas en Córdoba")).toBeVisible();
    await expect(page.getByText("Página 1 de 2")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    await page.getByLabel("Miembro", { exact: true }).selectOption("u-ana");
    await expect.poll(() => calls.filter((c) => c.path === "/api/teams/activity").at(-1)?.search).toContain("member=u-ana");
    await page.getByLabel("Acción", { exact: true }).selectOption("lead_search");
    await expect.poll(() => calls.filter((c) => c.path === "/api/teams/activity").at(-1)?.search).toContain("action=lead_search");
    await page.getByRole("button", { name: "Siguiente" }).click();
    await expect.poll(() => calls.filter((c) => c.path === "/api/teams/activity").at(-1)?.search).toContain("page=2");
    await expect(page.getByRole("link", { name: "Exportar CSV" })).toHaveAttribute("href", /\/api\/teams\/activity\/export\?.*member=u-ana/);
    await expect(page.getByRole("link", { name: "Exportar Excel" })).toHaveAttribute("href", /\/api\/teams\/activity\/export\?.*member=u-ana.*format=xlsx/);
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT.replace(/teams$/, "teams-activity")}-desktop.png`, fullPage: true });
  });

  test("TRAZABILIDAD DEL EQUIPO: sin actividad muestra el estado vacío", async ({ page }) => {
    await mockApi(page, { activity: { items: [], page: 1, totalPages: 1, summary: { byMember: [] } } });
    await page.goto("/teams");
    await page.getByRole("tab", { name: "Actividad" }).click();
    await expect(page.getByText("Sin actividad para estos filtros")).toBeVisible();
    await expect(page.getByText("Todavía no hay miembros con actividad.")).toBeVisible();
  });

  test("UNIRSE A EQUIPO: con sesión acepta la invitación y entra a Lead Suite", async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto("/teams/join?token=tok-link");
    await expect(page.getByRole("heading", { name: "Te invitaron a Loruppa" })).toBeVisible();
    await expect(page.getByText("Vas a entrar como Vendedor.")).toBeVisible();
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-join-session.png` });
    await page.getByRole("button", { name: "Aceptar invitación" }).click();
    await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/api/teams/join")?.body).toEqual({ token: "tok-link" });
    await expect(page).toHaveURL(/\/lead-suite$/);
  });

  test("UNIRSE A EQUIPO: muestra la cuenta con sesión y, si el email no coincide, ofrece cambiar de cuenta", async ({ page }) => {
    const calls = await mockApi(page, { join: { body: { business: { name: "Loruppa" }, role: "seller", email: "hola@leadta.app", valid: true, hasSession: true } } });
    await page.route("**/api/auth/logout", (route) => route.fulfill({ status: 200, json: { ok: true } }));
    await page.goto("/teams/join?token=tok-link");
    await expect(page.getByText("La invitación es para hola@leadta.app.")).toBeVisible();
    await expect(page.getByTestId("join-session")).toContainText(`Sesión iniciada como ${user.email}.`);
    await expect(page.getByText("Esta invitación es para otra cuenta. Cambiá de cuenta para aceptarla.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Aceptar invitación" })).toBeDisabled();
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-join-mismatch.png` });
    await page.getByRole("button", { name: "Cambiar de cuenta" }).click();
    await expect(page).toHaveURL(/\/login\?invite=tok-link$/);
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/teams/join")).toBe(false);
  });

  test("UNIRSE A EQUIPO: si el email coincide con la sesión no ofrece cambiar de cuenta", async ({ page }) => {
    await mockApi(page, { join: { body: { business: { name: "Loruppa" }, role: "seller", email: user.email.toUpperCase(), valid: true, hasSession: true } } });
    await page.goto("/teams/join?token=tok-link");
    await expect(page.getByTestId("join-session")).toContainText(user.email);
    await expect(page.getByRole("button", { name: "Aceptar invitación" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Cambiar de cuenta" })).toHaveCount(0);
  });

  test("UNIRSE A EQUIPO: sin sesión ofrece crear cuenta o iniciar sesión con la invitación", async ({ page }) => {
    await mockApi(page, { signedIn: false });
    await page.goto("/teams/join?token=tok-link");
    await expect(page.getByRole("heading", { name: "Te invitaron a Loruppa" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Crear cuenta" })).toHaveAttribute("href", "/register?invite=tok-link");
    await expect(page.getByRole("link", { name: "Ya tengo cuenta" })).toHaveAttribute("href", "/login?invite=tok-link");
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-join-guest.png` });
  });

  test("UNIRSE A EQUIPO: token inválido o vencido muestra el mensaje", async ({ page }) => {
    await mockApi(page, { join: { status: 404, body: { error: "invalid_token" } } });
    await page.goto("/teams/join?token=malo");
    await expect(page.getByRole("heading", { name: "Invitación no válida" })).toBeVisible();
    await mockApi(page, { join: { status: 410, body: { error: "expired" } } });
    await page.goto("/teams/join?token=viejo");
    await expect(page.getByRole("heading", { name: "La invitación venció" })).toBeVisible();
  });

  test("UNIRSE A EQUIPO: el registro con ?invite= muestra el negocio y prellena el email", async ({ page }) => {
    await mockApi(page, { signedIn: false, join: { body: { business: { name: "Loruppa" }, role: "seller", email: "nueva@example.com", valid: true, hasSession: false } } });
    await page.goto("/register?invite=tok-link");
    await expect(page.getByText("Te estás uniendo a Loruppa como Vendedor.")).toBeVisible();
    await expect(page.getByLabel("Email", { exact: false }).first()).toHaveValue("nueva@example.com");
  });

  test("UNIRSE A EQUIPO: Google lleva la invitación y un fallo vuelve a /login con el mensaje", async ({ page }) => {
    await mockApi(page, { signedIn: false });
    await page.goto("/login?invite=tok-link");
    const href = await page.evaluate(() => {
      const link = document.querySelector<HTMLAnchorElement>("a.google-auth-button")!;
      link.addEventListener("click", (event) => event.preventDefault(), { once: true });
      link.click();
      return link.getAttribute("href");
    });
    expect(href).toContain("/api/auth/google?");
    expect(href).toContain("invite=tok-link");
    await page.goto("/login?authError=invite&inviteError=email_mismatch");
    await expect(page.getByText("Esta invitación es para otro email. Iniciá sesión con la cuenta invitada.")).toBeVisible();
    await page.goto("/login?authError=invite&inviteError=expired");
    await expect(page.getByText("La invitación venció. Pedí una nueva a quien te invitó.")).toBeVisible();
  });

  test("NEGOCIOS COMO MIEMBRO: el selector muestra el ícono del rol en los negocios ajenos", async ({ page }) => {
    await mockApi(page, { memberships: [{ businessId: "b2", businessName: "Panadería Sol", role: "seller" }, { businessId: "b3", businessName: "Taller Norte", role: "admin" }] });
    await page.goto("/negocios");
    await nav(page).getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true }).click();
    const menu = page.getByRole("menu", { name: "Tus negocios" });
    await expect(menu.getByRole("menuitem", { name: /Loruppa/ }).getByRole("img", { name: /Vendedor|Administrador/ })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: /Panadería Sol/ }).getByRole("img", { name: "Vendedor" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /Taller Norte/ }).getByRole("img", { name: "Administrador" })).toBeVisible();
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-switcher-desktop.png` });
  });

  test("NEGOCIOS COMO MIEMBRO: un vendedor no ve Equipos, planes ni crear negocio", async ({ page }) => {
    await mockApi(page, { kind: "member", memberships: [{ businessId: "b2", businessName: "Panadería Sol", role: "seller" }] });
    await page.goto("/negocios");
    await nav(page).getByRole("button", { name: /Espacio de Trabajo: Panadería Sol/ }).click();
    const menu = page.getByRole("menu", { name: "Tus negocios" });
    await expect(menu.getByRole("menuitem", { name: /Panadería Sol/ }).getByRole("img", { name: "Vendedor" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Nuevo negocio" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(nav(page).locator('a[href="/pricing"]')).toHaveCount(0);
    await nav(page).getByRole("button", { name: user.email }).click();
    await expect(page.getByRole("menu", { name: user.email }).getByRole("menuitem", { name: "Equipos" })).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("button", { name: "Nuevo negocio" })).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("button", { name: /Acciones/ })).toHaveCount(0);
  });
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("GESTIONAR EQUIPO: en móvil no hay scroll horizontal de la página", async ({ page }) => {
    await mockApi(page);
    await page.goto("/teams");
    await expect(rowOf(page, "Ana Pérez")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-mobile.png`, fullPage: true });
  });

  test("UNIRSE A EQUIPO: la invitación se ve completa en móvil", async ({ page }) => {
    await mockApi(page, { signedIn: false });
    await page.goto("/teams/join?token=tok-link");
    await expect(page.getByRole("link", { name: "Crear cuenta" })).toBeVisible();
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-join-mobile.png` });
  });

  test("NEGOCIOS COMO MIEMBRO: el selector muestra los íconos de rol en móvil", async ({ page }) => {
    await mockApi(page, { memberships: [{ businessId: "b2", businessName: "Panadería Sol", role: "seller" }, { businessId: "b3", businessName: "Taller Norte", role: "admin" }] });
    await page.goto("/negocios");
    await page.getByRole("button", { name: "Abrir menú" }).click();
    await nav(page).getByRole("button", { name: "Espacio de Trabajo: Loruppa", exact: true }).click();
    const menu = page.getByRole("menu", { name: "Tus negocios" });
    await expect(menu.getByRole("menuitem", { name: /Panadería Sol/ }).getByRole("img", { name: "Vendedor" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /Taller Norte/ }).getByRole("img", { name: "Administrador" })).toBeVisible();
    if (process.env.TEAMS_SHOT) await page.screenshot({ path: `${process.env.TEAMS_SHOT}-switcher-mobile.png` });
  });
});
