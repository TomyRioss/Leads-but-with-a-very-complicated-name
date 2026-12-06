import { expect, test } from "@playwright/test";

const USER_ID = "abc123def456ghi";
const fakeToken = () => `e30.${Buffer.from(JSON.stringify({ id: USER_ID, refreshable: true, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.sig`;
const setCookies = (headers: Record<string, string>) => (headers["set-cookie"] ?? "").split("\n");

test("CERRAR SESIÓN: borra la sesión y deja la marca de logout del usuario", async ({ request }) => {
  const response = await request.post("/api/auth/logout", { headers: { cookie: `leadta_session=${fakeToken()}` } });
  expect(response.status()).toBe(200);
  const cookies = setCookies(response.headers());
  expect(cookies.some((cookie) => /^leadta_session=;/.test(cookie) && /Max-Age=0/i.test(cookie))).toBe(true);
  expect(cookies.some((cookie) => cookie.startsWith(`leadta_signed_out=${USER_ID};`) && /HttpOnly/i.test(cookie))).toBe(true);
});

test("CERRAR SESIÓN: una cookie de sesión revivida por un pedido en vuelo no vale y /me la borra", async ({ request }) => {
  const response = await request.get("/api/auth/me", { headers: { cookie: `leadta_session=${fakeToken()}; leadta_signed_out=${USER_ID}` } });
  expect(response.status()).toBe(200);
  expect((await response.json()).user).toBeNull();
  expect(setCookies(response.headers()).some((cookie) => /^leadta_session=;/.test(cookie) && /Max-Age=0/i.test(cookie))).toBe(true);
});

test("CERRAR SESIÓN: tras el logout, Ingresar en la landing muestra el formulario", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "leadta_session", value: fakeToken(), url: baseURL! }]);
  await page.goto("/");
  expect((await page.request.post("/api/auth/logout")).status()).toBe(200);
  await page.reload();
  await page.getByRole("link", { name: "Ingresar" }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Ingresa a Leadta" })).toBeVisible();
  expect((await (await page.request.get("/api/auth/me")).json()).user).toBeNull();
});
