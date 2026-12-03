import { pocketBaseFetch } from "@/lib/server/pocketbase";
import type { Lead } from "@/lib/types";
import { getLeadColumnValue, getLeadColumns, type LeadColumnKey } from "@/lib/types";
import { getTranslator, resolveLocale, type Translator } from "@/lib/server/locale";
import { NextResponse } from "next/server";
import { TOPUP_MAX_MISSING } from "@/lib/lead-rules";
import { CONTACT_STATUSES, type LeadContactStatus } from "@/lib/lead-suite";
import { withArchiveFilter } from "@/lib/server/lead-suite";
import { parseExportIds } from "@/lib/lead-archive";
import { withScope } from "@/lib/server/business-scope";
import type { BusinessScope, Owner } from "@/lib/business-scope";

export type ExportTable = { columns: { key: LeadColumnKey; label: string }[]; rows: string[][] };
export type UserExportFilters = { status?: LeadContactStatus; query?: string; archived?: boolean; ids?: string[] };

// ponytail: ceiling of the all-leads export (10 pages of 500); raise it or stream if users outgrow it.
export const USER_EXPORT_MAX_ROWS = 5000;
const USER_EXPORT_PAGE_SIZE = 500;

/** PocketBase filter literal: JSON string escaping, same as lib/server/lead-suite.ts. */
const quote = (value: string) => JSON.stringify(value);

/** Columns and rows shared by the XLSX and CSV routes so both always match. */
function buildExportTable(request: Request, leads: Lead[]): ExportTable {
  const columnT = getTranslator(resolveLocale(request), "Search");
  const columnLabel = (key: string, fallback: string) => {
    const match = /^(review|rating)_([1-5])$/.exec(key);
    if (match) return columnT(`columns.${match[1]}`, { number: match[2] });
    return /^(name|maps_url|address|phone|email|review_count|average_rating|website|category|pain_points|enrichment)$/.test(key) ? columnT(`columns.${key}`) : fallback;
  };
  const columns = getLeadColumns(leads, [], true, columnLabel);
  const rows = leads.map((lead) => columns.map((column) => getLeadColumnValue(lead, column.key, columnT("ownerResponse"))));
  return { columns, rows };
}

/**
 * Export of one batch. Returns null when the batch doesn't exist or isn't the owner's (with a scope: the active business's).
 */
export async function loadExportTable(request: Request, owner: Owner, batchId: string): Promise<ExportTable | null> {
  const ownedBatch = await withScope(owner, (filters) => pocketBaseFetch<{ items: { id: string }[] }>(
    `/api/collections/lead_batches/records?perPage=1&skipTotal=1&fields=id&filter=${encodeURIComponent(`id = ${quote(batchId)} && ${filters.batch}`)}`,
  ));
  if (!ownedBatch.items.length) return null;

  const leadsFilter = encodeURIComponent(`batch = "${batchId}"`);
  const result = await pocketBaseFetch<{ items: Lead[] }>(
    `/api/collections/leads/records?perPage=${TOPUP_MAX_MISSING}&skipTotal=1&sort=created_at&filter=${leadsFilter}`,
  );
  return buildExportTable(request, result.items);
}

/**
 * Export of all the active business's leads (ownership: batch.user + batch.business), with the same status / name filters as
 * GET /api/lead-suite/leads. Archived leads are left out unless `archived` is set (Archivados view). Capped at USER_EXPORT_MAX_ROWS.
 */
export async function loadUserExportTable(request: Request, scope: BusinessScope, filters: UserExportFilters): Promise<ExportTable> {
  return withScope(scope, (scopeFilters) => loadScopedExportTable(request, scopeFilters.lead, filters));
}

async function loadScopedExportTable(request: Request, ownLead: string, filters: UserExportFilters): Promise<ExportTable> {
  const conditions = [ownLead];
  // PocketBase stores the not-contacted state as "".
  if (filters.status) conditions.push(`contact_status = ${quote(filters.status === "not_contacted" ? "" : filters.status)}`);
  // Selected rows only: ids are validated (parseExportIds) and still go through the ownership filter in `conditions`.
  if (filters.ids?.length) conditions.push(`(${filters.ids.map((id) => `id = ${quote(id)}`).join(" || ")})`);
  const term = filters.query?.trim().slice(0, 120);
  if (term) conditions.push(`name ~ ${quote(term)}`);
  const leads = await withArchiveFilter(Boolean(filters.archived), async (archiveFilter) => {
    const filter = [...conditions, archiveFilter].filter(Boolean).join(" && ");
    const rows: Lead[] = [];
    for (let page = 1; rows.length < USER_EXPORT_MAX_ROWS; page++) {
      const params = new URLSearchParams({
        filter,
        sort: "name,id",
        page: String(page),
        perPage: String(USER_EXPORT_PAGE_SIZE),
        skipTotal: "1",
      });
      const result = await pocketBaseFetch<{ items: Lead[] }>(`/api/collections/leads/records?${params.toString()}`);
      rows.push(...result.items.slice(0, USER_EXPORT_MAX_ROWS - rows.length));
      if (result.items.length < USER_EXPORT_PAGE_SIZE) break;
    }
    return rows;
  });
  return buildExportTable(request, leads);
}

const EXPORT_STATUSES: readonly string[] = ["not_contacted", ...CONTACT_STATUSES];

/**
 * Resolves the export of a request for both routes: `?batchId=` exports one batch of the active business; without it,
 * all the business's leads filtered by `?status=` and `?q=`. `baseName` is the file name without extension.
 */
export async function resolveExport(
  request: Request,
  scope: BusinessScope,
): Promise<{ table: ExportTable; baseName: string } | { error: "invalidBatch" | "invalidStatus" | "invalidIds" | "notFound" }> {
  const params = new URL(request.url).searchParams;
  const batchId = params.get("batchId");
  if (batchId !== null) {
    if (!/^[a-zA-Z0-9]{15}$/.test(batchId)) return { error: "invalidBatch" };
    const table = await loadExportTable(request, scope, batchId);
    return table ? { table, baseName: `leadta-${batchId}` } : { error: "notFound" };
  }
  const rawIds = params.get("ids");
  const ids = rawIds === null ? undefined : parseExportIds(rawIds);
  if (ids === null) return { error: "invalidIds" };
  const status = params.get("status");
  if (status && !EXPORT_STATUSES.includes(status)) return { error: "invalidStatus" };
  const table = await loadUserExportTable(request, scope, {
    status: (status || undefined) as LeadContactStatus | undefined,
    query: params.get("q") ?? undefined,
    archived: params.get("archived") === "1",
    ids,
  });
  return { table, baseName: "leadta-leads" };
}

/** HTTP response for a resolveExport error; `t` is the request's Errors translator. */
export function exportErrorResponse(t: Translator, error: "invalidBatch" | "invalidStatus" | "invalidIds" | "notFound") {
  if (error === "notFound") return NextResponse.json({ error: t("batchNotFound") }, { status: 404 });
  return NextResponse.json({ error: t(error === "invalidBatch" ? "selectValidBatch" : "generic") }, { status: 400 });
}

/**
 * RFC 4180 CSV with a UTF-8 BOM so spreadsheet apps keep accents. Cells a spreadsheet would run as a formula
 * (= @ tab CR, or + / - not followed by a plain phone number) get a leading apostrophe.
 */
export function toCsv(table: ExportTable) {
  const cell = (value: string) => {
    let text = value ?? "";
    if (/^[=@\t\r]/.test(text) || /^[+-](?![\d\s().-]+$)/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [table.columns.map((column) => cell(column.label)), ...table.rows.map((row) => row.map(cell))].map((line) => line.join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
