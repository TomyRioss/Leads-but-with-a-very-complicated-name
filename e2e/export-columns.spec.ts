import { expect, test, type Page, type Route } from "@playwright/test";
import { inflateRawSync } from "node:zlib";
import { buildExportTable } from "../lib/server/export-rows";
import { buildLeadsXlsx } from "../lib/server/export-xlsx";
import { toCsv } from "../lib/lead-export";
import type { Lead } from "../lib/types";

// EXPORTAR LEADS CSV/XLSX: toda exportación lleva exactamente 7 columnas (Nombre del negocio, Teléfono, Mail, Clientes, Website, Rubro, Dolores).
// Sin PocketBase: los leads son datos falsos; las rutas /api/export/* se simulan en el navegador con la salida de la misma canalización del servidor
// (buildExportTable + toCsv + buildLeadsXlsx). Nada llega a producción.

const HEADERS = {
  es: ["Nombre del negocio", "Teléfono", "Mail", "Clientes", "Website", "Rubro", "Dolores"],
  en: ["Business name", "Phone", "Email", "Customers", "Website", "Category", "Pain points"],
};

const leads = [
  {
    id: "aaaaaaaaaaaaaa1", name: 'Pizzería "Don, Ugo"', phone: "+54 11 5555-1234", email: "ugo@example.com", review_count: "1200",
    website: "https://ugo.example.com/?utm_source=maps", category: "Pizzería", pain_points: "x",
    pain_points_detail: { summary: "", findings: [], limitations: "", tags: ["Demora en atención", "Precios poco claros"] },
    maps_url: "https://maps.example.com/x", address: "Calle 1", average_rating: "4.5", source_reviews: [], source_context: {},
  },
  {
    id: "aaaaaaaaaaaaaa2", name: "=HYPERLINK(1)", phone: "", email: "", review_count: "", website: "", category: "Bar", pain_points: "",
    pain_points_detail: null, maps_url: "", address: "", average_rating: "", source_reviews: [], source_context: {},
  },
] as unknown as Lead[];

const requestFor = (locale: "es" | "en") => new Request("http://localhost/api/export/csv", { headers: { "accept-language": locale } });

/** Lee las filas de texto de la primera hoja de un .xlsx (zip con deflate; sin dependencias). */
function readXlsxRows(buffer: Buffer): string[][] {
  const entries = new Map<string, Buffer>();
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  let offset = buffer.readUInt32LE(end + 16);
  for (let index = buffer.readUInt16LE(end + 10); index > 0; index--) {
    const method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(dataStart, dataStart + size);
    entries.set(name, method === 8 ? inflateRawSync(data) : data);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  const decode = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const shared = [...(entries.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((match) => decode([...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => part[1]).join("")));
  const sheet = entries.get("xl/worksheets/sheet1.xml")?.toString("utf8") ?? "";
  return [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
    [...row[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((cell) => {
      const attrs = cell[1];
      const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(cell[2] ?? "")?.[1];
      const value = /<v>([\s\S]*?)<\/v>/.exec(cell[2] ?? "")?.[1] ?? "";
      if (inline !== undefined) return decode(inline);
      return /t="s"/.test(attrs) ? shared[Number(value)] ?? "" : decode(value);
    }),
  );
}

test.describe("pipeline de exportación", () => {
  // El inglés está desactivado: resolveLocale siempre devuelve español.
  for (const locale of ["es"] as const) {
    test(`EXPORTAR LEADS CSV/XLSX: ${locale} exporta solo las 7 columnas en orden`, async () => {
      const table = buildExportTable(requestFor(locale), leads);
      expect(table.columns.map((column) => column.label)).toEqual(HEADERS[locale]);
      expect(table.rows[0]).toEqual(['Pizzería "Don, Ugo"', "+54 11 5555-1234", "ugo@example.com", "1200", "https://ugo.example.com", "Pizzería", "Demora en atención; Precios poco claros"]);

      const csv = toCsv(table).replace(/^﻿/, "").split("\r\n");
      expect(csv[0]).toBe(HEADERS[locale].join(","));
      expect(csv[1]).toBe('"Pizzería ""Don, Ugo""",+54 11 5555-1234,ugo@example.com,1200,https://ugo.example.com,Pizzería,Demora en atención; Precios poco claros');
      expect(csv[2].startsWith("'=HYPERLINK(1),")).toBe(true);

      const xlsxRows = readXlsxRows(Buffer.from(await buildLeadsXlsx(table)));
      expect(xlsxRows[0]).toEqual(HEADERS[locale]);
      expect(xlsxRows[1]).toEqual(table.rows[0]);
      expect(xlsxRows.every((row) => row.length <= 7)).toBe(true);
    });
  }
});

// ---- Descarga desde la UI de Lead Suite (rutas simuladas con la salida real de la canalización) ----

const user = { id: "ec-e2e", email: "ec@example.com", name: "EC", credits: 50, role: "user", access: "ok", trialEndsAt: "" };
const now = "2026-11-20T12:00:00.000Z";
const metrics = {
  range: { from: now, to: now }, totalContactedLeads: 0, contactsInRange: 0, leadsContactedInRange: 0,
  byChannel: { whatsapp: 0, email: 0, phone: 0, instagram: 0, linkedin: 0, in_person: 0, other: 0 },
  byStatus: { not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 },
  byWeek: [], byCategory: [], byHour: Array(24).fill(0), replyRate: 0, pendingFollowUps: [],
};

async function mockApi(page: Page) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  const table = buildExportTable(requestFor("es"), leads);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/export/csv") return route.fulfill({ status: 200, contentType: "text/csv; charset=utf-8", body: toCsv(table), headers: { "Content-Disposition": 'attachment; filename="leadta-leads.csv"' } });
    if (pathname === "/api/export/xlsx") return route.fulfill({ status: 200, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: Buffer.from(await buildLeadsXlsx(table)), headers: { "Content-Disposition": 'attachment; filename="leadta-leads.xlsx"' } });
    if (route.request().method() !== "GET") return json(route, { error: "blocked_in_e2e" }, 403);
    if (pathname === "/api/auth/me") return json(route, { user });
    if (pathname === "/api/subscriptions") return json(route, { subscription: null });
    if (pathname === "/api/businesses") return json(route, { businesses: [], activeId: "" });
    if (pathname === "/api/lead-suite/dashboard") return json(route, { metrics, recentContacts: [], latestReport: null });
    if (pathname === "/api/lead-suite/leads") {
      return json(route, { items: leads.map((lead) => ({ id: lead.id, name: lead.name, category: lead.category, city: "CABA", phone: lead.phone, website: "", batchId: "abcdefghij12345", contactStatus: "not_contacted", lastContactedAt: null })), page: 1, totalPages: 1 });
    }
    return json(route, {});
  });
}

test("EXPORTAR LEADS CSV/XLSX: los archivos descargados desde Lead Suite traen exactamente 7 encabezados", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lead-suite?tab=leads");
  await expect(page.getByText("Pizzería \"Don, Ugo\"").first()).toBeVisible();

  // La descarga por <a download> es una navegación que no pasa por page.route: se pide el href de cada botón desde la página (misma ruta simulada).
  const fetchAsBase64 = (href: string) => page.evaluate(async (url) => {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let binary = "";
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary);
  }, href);
  const csvHref = await page.getByRole("link", { name: "Exportar CSV" }).getAttribute("href");
  const xlsxHref = await page.getByRole("link", { name: "Exportar Excel" }).getAttribute("href");
  expect(csvHref).toBe("/api/export/csv");
  expect(xlsxHref).toBe("/api/export/xlsx");

  const csv = Buffer.from(await fetchAsBase64(csvHref!), "base64").toString("utf8").replace(/^﻿/, "").split("\r\n");
  expect(csv[0].split(",")).toEqual(HEADERS.es);
  expect(readXlsxRows(Buffer.from(await fetchAsBase64(xlsxHref!), "base64"))[0]).toEqual(HEADERS.es);
});
