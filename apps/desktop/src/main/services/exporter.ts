/**
 * Exports: any report to Excel or PDF (spec §11), and "export everything to Excel"
 * (spec §14) — every table of the database, one sheet each, as a last-resort escape hatch.
 */
import ExcelJS from 'exceljs';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { SYNCED_TABLES } from '@azizpos/db/sqlite';
import { formatMoney, formatScaled, type SypUnit } from '@azizpos/core';
import type { AppContext } from './context';
import type { Column, ReportResult } from './reports';
import { esc } from '../printing/templates';
import { FONT_CSS } from './printing';

export interface ExportLabels {
  readonly title: string;
  /** Translated header per column key. */
  readonly headers: Readonly<Record<string, string>>;
  /** Translations for cell values that are i18n keys (e.g. document types). */
  readonly values?: Readonly<Record<string, string>>;
  readonly lang: 'ar' | 'en';
  readonly sypUnit: SypUnit;
}

/** A calendar day written "YYYY-MM-DD" (report days, expiry dates) as [year, month, day]. */
function calendarDay(v: unknown): [number, number, number] | null {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function currencyOf(c: Column, row: Record<string, unknown>): 'USD' | 'SYP' {
  if (!c.currency) return 'USD';
  return typeof c.currency === 'object' ? ((row[c.currency.field] as 'USD' | 'SYP') ?? 'USD') : c.currency;
}

/** Numeric value in major units for Excel (money / qty / rate), or text. */
function excelValue(c: Column, row: Record<string, unknown>, labels: ExportLabels): ExcelJS.CellValue {
  const v = row[c.key];
  if (v === null || v === undefined) return null;
  switch (c.kind) {
    case 'money': {
      const cur = currencyOf(c, row);
      return cur === 'SYP' && labels.sypUnit === 'old' ? Number(v) : Number(v) / 100;
    }
    case 'unit_amount':
      return Number(v) / 10_000;
    case 'qty':
      return Number(v) / 1000;
    case 'rate':
      return Number(v) / 10_000;
    case 'bps':
      return Number(v) / 10_000;
    case 'int':
      return Number(v);
    case 'date': {
      const d = calendarDay(v);
      return d ? new Date(Date.UTC(d[0], d[1] - 1, d[2])) : typeof v === 'number' ? new Date(v) : String(v);
    }
    case 'datetime':
      return typeof v === 'number' ? new Date(v) : String(v);
    default: {
      const s = String(v);
      return labels.values?.[s] ?? s;
    }
  }
}

function numFmt(c: Column, labels: ExportLabels): string | undefined {
  if (c.kind === 'money') return labels.sypUnit === 'old' && c.currency === 'SYP' ? '#,##0' : '#,##0.00';
  if (c.kind === 'qty') return '#,##0.###';
  if (c.kind === 'bps') return '0.00%';
  if (c.kind === 'rate' || c.kind === 'unit_amount') return '#,##0.0000';
  if (c.kind === 'datetime') return 'yyyy-mm-dd hh:mm';
  if (c.kind === 'date') return 'yyyy-mm-dd';
  return undefined;
}

export async function reportToXlsx(report: ReportResult, labels: ExportLabels, file: string): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AzizPOS';
  const ws = wb.addWorksheet(labels.title.slice(0, 31), { views: [{ rightToLeft: labels.lang === 'ar', state: 'frozen', ySplit: 1 }] });
  ws.columns = report.columns.map((c) => ({ header: labels.headers[c.key] ?? c.key, key: c.key, width: c.kind === 'text' ? 30 : 16, style: { numFmt: numFmt(c, labels) } }));
  ws.getRow(1).font = { bold: true };
  for (const row of report.rows) ws.addRow(Object.fromEntries(report.columns.map((c) => [c.key, excelValue(c, row, labels)])));
  if (report.totals && Object.keys(report.totals).length) {
    const totalRow = ws.addRow(Object.fromEntries(report.columns.map((c) => [c.key, c.key in (report.totals ?? {}) ? excelValue(c, { [c.key]: report.totals?.[c.key] }, labels) : null])));
    totalRow.font = { bold: true };
  }
  await wb.xlsx.writeFile(file);
}

function cellText(c: Column, row: Record<string, unknown>, labels: ExportLabels): string {
  const v = row[c.key];
  if (v === null || v === undefined || v === '') return '';
  switch (c.kind) {
    case 'money':
      return formatMoney({ currency: currencyOf(c, row), minor: Number(v) }, { sypUnit: labels.sypUnit, lang: labels.lang });
    case 'unit_amount':
      return formatScaled(BigInt(Number(v)), 4);
    case 'qty':
      return formatScaled(BigInt(Number(v)), 3).replace(/\.?0+$/, '');
    case 'rate':
      return formatScaled(BigInt(Number(v)), 4);
    case 'bps':
      return `${formatScaled(BigInt(Number(v)), 2)}%`;
    case 'date': {
      const d = calendarDay(v);
      const locale = labels.lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB';
      return d ? new Date(d[0], d[1] - 1, d[2]).toLocaleDateString(locale) : typeof v === 'number' ? new Date(v).toLocaleDateString(locale) : String(v);
    }
    case 'datetime':
      return typeof v === 'number' ? new Date(v).toLocaleString(labels.lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB') : String(v);
    default:
      return labels.values?.[String(v)] ?? String(v);
  }
}

/** HTML table for PDF export (printed with Chromium's printToPDF by the main process). */
export function reportHtml(report: ReportResult, labels: ExportLabels): string {
  const head = report.columns.map((c) => `<th>${esc(labels.headers[c.key] ?? c.key)}</th>`).join('');
  const body = report.rows.map((r) => `<tr>${report.columns.map((c) => `<td class="${c.kind === 'text' ? '' : 'n'}">${esc(cellText(c, r, labels))}</td>`).join('')}</tr>`).join('');
  const totals = report.totals && Object.keys(report.totals).length ? `<tr class="t">${report.columns.map((c) => `<td class="n">${c.key in (report.totals ?? {}) ? esc(cellText(c, { [c.key]: report.totals?.[c.key] }, labels)) : ''}</td>`).join('')}</tr>` : '';
  return `<!doctype html><html lang="${labels.lang}" dir="${labels.lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
  <style>${FONT_CSS} body{font-family:'AzizSans',Tahoma,Arial,sans-serif;font-size:10px;margin:10mm} h1{font-size:15px}
  table{border-collapse:collapse;width:100%} th,td{border:1px solid #999;padding:3px 5px} th{background:#eee} td.n{text-align:end;white-space:nowrap} tr.t td{font-weight:700;background:#f6f6f6}</style>
  </head><body><h1>${esc(labels.title)}</h1><table><thead><tr>${head}</tr></thead><tbody>${body}${totals}</tbody></table></body></html>`;
}

/** Every table (synced and local) to one workbook. Streams rows to keep memory low. */
export async function exportEverything(ctx: AppContext, file: string): Promise<{ tables: number; rows: number }> {
  ctx.require('backup.create');
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: file, useStyles: false, useSharedStrings: false });
  const names = [...Object.values(SYNCED_TABLES).map((t) => getTableConfig(t).name), 'outbox', 'local_state', 'doc_counters'];
  let total = 0;
  for (const name of names) {
    const ws = wb.addWorksheet(name.slice(0, 31));
    const stmt = ctx.sqlite.prepare(`SELECT * FROM "${name}"`);
    const cols = stmt.columns().map((c) => c.name);
    ws.addRow(cols).commit();
    for (const row of stmt.iterate() as Iterable<Record<string, unknown>>) {
      ws.addRow(cols.map((c) => row[c] as ExcelJS.CellValue)).commit();
      total += 1;
    }
    ws.commit();
  }
  await wb.commit();
  ctx.audit('export.everything', { details: { file, rows: total } });
  return { tables: names.length, rows: total };
}
