import { expect, test } from "@playwright/test";

// WhatsApp y Gmail por negocio (ORQ-1-0186): sin sesión ningún endpoint de integraciones lee ni escribe canales.
// e2e corre contra PocketBase de producción: solo se prueba el bloqueo, nunca se crea nada.
const REF = "a".repeat(40);
const json: [string, "GET" | "POST", string][] = [
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): estado de Google", "GET", "/api/integrations/google/status"],
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): desconectar Google", "POST", "/api/integrations/google/disconnect"],
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): token del picker de Google", "GET", "/api/integrations/google/picker-token"],
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): estado de WhatsApp", "GET", "/api/integrations/whatsapp/status"],
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): conectar WhatsApp", "POST", "/api/integrations/whatsapp/connect"],
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): desconectar WhatsApp", "POST", "/api/integrations/whatsapp/disconnect"],
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): estado de un mensaje de WhatsApp", "GET", `/api/integrations/whatsapp/messages/${REF}`],
  ["CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): callback del worker sin secreto", "POST", "/api/integrations/whatsapp/events"],
];

for (const [feature, method, path] of json) {
  test(`${feature} responde 401 sin sesión`, async ({ request }) => {
    const response = await request.fetch(path, { method, data: method === "POST" ? { businessId: "aaaaaaaaaaaaaaa", leadId: "bbbbbbbbbbbbbbb", type: "sent", text: "x" } : undefined });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });
}

// El OAuth de Google es navegación del navegador: sin sesión redirige a /login en vez de responder JSON.
for (const path of ["/api/integrations/google/connect?features=gmail", "/api/integrations/google/callback?code=x&state=y"]) {
  test(`CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP): ${path.split("?")[0]} sin sesión va a /login`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(response.status());
    expect(new URL(response.headers().location ?? "", "http://localhost").pathname).toBe("/login");
  });
}
