/**
 * Data import wizard (spec §10): Excel/CSV -> column mapping -> dry run with a row-by-row
 * error report -> import. Items (code, names, barcode, unit, cost, price, currency, quantity)
 * and customers/suppliers with opening balances per currency. Opening stock and balances are
 * posted as opening documents.
 *
 * CSV files from older Windows programs are often Windows-1256 (Arabic); UTF-8 is tried first.
 */
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { isNull } from 'drizzle-orm';
import { categories, items, parties } from '@azizpos/db/sqlite';
import { convert, normalizeArabic, parseDecimal } from '@azizpos/core';
import type { AppContext } from './context';
import { AppError } from './errors';
import { getItem, saveItem } from './catalog';
import { savePartyRow } from './parties';
import { postAdjustmentDocument } from './inventory';
import { postOpeningBalancesDocument } from './vouchers';
import { requireRate } from './rates';
import { getShopSetting } from './settings';

export interface SheetPreview {
  readonly name: string;
  readonly headers: string[];
  readonly sample: string[][];
  readonly rowCount: number;
}

export interface ParsedFile {
  readonly sheets: { name: string; headers: string[]; rows: string[][] }[];
}

/* ---------------- Reading files ---------------- */

export function decodeText(buf: Buffer): string {
  const bom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const body = bom ? buf.subarray(3) : buf;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return new TextDecoder('windows-1256').decode(body);
  }
}

/** RFC 4180-ish CSV parser (quotes, doubled quotes, CRLF). Detects ; or tab separators. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].reduce((best, s) => (firstLine.split(s).length > firstLine.split(best).length ? s : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('result' in v && v.result !== undefined) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if (v instanceof Date) return v.toISOString();
    return '';
  }
  return String(v);
}

export async function readImportFile(file: string): Promise<ParsedFile> {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.csv' || ext === '.txt') {
    const rows = parseCsv(decodeText(fs.readFileSync(file)));
    return { sheets: [{ name: path.basename(file), headers: (rows[0] ?? []).map((h) => h.trim()), rows: rows.slice(1) }] };
  }
  if (ext !== '.xlsx') throw new AppError('errors.import_format');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return {
    sheets: wb.worksheets.map((ws) => {
      const all: string[][] = [];
      ws.eachRow({ includeEmpty: false }, (r) => {
        const values = (r.values as ExcelJS.CellValue[]).slice(1);
        all.push(values.map((v) => cellText(v).trim()));
      });
      const width = Math.max(0, ...all.map((r) => r.length));
      const padded = all.map((r) => [...r, ...Array(width - r.length).fill('')]);
      return { name: ws.name, headers: padded[0] ?? [], rows: padded.slice(1) };
    }),
  };
}

export async function previewImportFile(file: string): Promise<SheetPreview[]> {
  const parsed = await readImportFile(file);
  return parsed.sheets.map((s) => ({ name: s.name, headers: s.headers, sample: s.rows.slice(0, 10), rowCount: s.rows.length }));
}

/* ---------------- Mapping ---------------- */

export const ITEM_FIELDS = ['code', 'nameAr', 'nameEn', 'barcode', 'unit', 'category', 'cost', 'price', 'currency', 'quantity', 'minQty'] as const;
export const PARTY_FIELDS = ['code', 'nameAr', 'nameEn', 'phone', 'address', 'balanceUsd', 'balanceSyp', 'creditLimitUsd'] as const;

/** Guess the mapping from header names (Arabic or English). */
export function guessMapping(target: 'items' | 'customers' | 'suppliers', headers: readonly string[]): Record<string, number> {
  const hints: Record<string, string[]> = {
    code: ['code', 'رمز', 'كود', 'الرمز', 'رقم المادة'],
    nameAr: ['name', 'اسم', 'الاسم', 'اسم المادة', 'البيان'],
    nameEn: ['english', 'name en', 'الاسم الاجنبي', 'اسم لاتيني'],
    barcode: ['barcode', 'باركود', 'الباركود'],
    unit: ['unit', 'وحده', 'الوحده'],
    category: ['category', 'group', 'مجموعه', 'الصنف', 'التصنيف'],
    cost: ['cost', 'تكلفه', 'الكلفه', 'سعر الشراء'],
    price: ['price', 'سعر', 'سعر المبيع', 'المبيع'],
    currency: ['currency', 'عمله', 'العمله'],
    quantity: ['qty', 'quantity', 'كميه', 'الكميه', 'الرصيد'],
    minQty: ['min', 'حد ادني', 'الحد الادني'],
    phone: ['phone', 'mobile', 'هاتف', 'موبايل', 'جوال'],
    address: ['address', 'عنوان', 'العنوان'],
    balanceUsd: ['usd', 'dollar', 'دولار', 'رصيد دولار'],
    balanceSyp: ['syp', 'ليره', 'سوري', 'رصيد ليره'],
    creditLimitUsd: ['limit', 'سقف', 'حد الائتمان'],
  };
  const fields: readonly string[] = target === 'items' ? ITEM_FIELDS : PARTY_FIELDS;
  const norm = headers.map((h) => normalizeArabic(h));
  const out: Record<string, number> = {};
  for (const f of fields) {
    const idx = norm.findIndex((h, i) => !Object.values(out).includes(i) && (hints[f] ?? []).some((k) => h === normalizeArabic(k) || h.includes(normalizeArabic(k))));
    if (idx >= 0) out[f] = idx;
  }
  return out;
}

export const importOptions = z.object({
  target: z.enum(['items', 'customers', 'suppliers']),
  sheet: z.string(),
  mapping: z.record(z.string(), z.number().int().nonnegative()),
  /** Currency for prices/costs when the file has no currency column (default USD). */
  defaultCurrency: z.enum(['USD', 'SYP']).default('USD'),
  /** SYP amounts in the file are in old pounds (1 = 1 old pound) or new pounds. */
  sypUnit: z.enum(['old', 'new']).default('new'),
  priceLevelId: z.string().nullable().optional(),
  warehouseId: z.string().nullable().optional(),
  /** Update items/parties whose code already exists (otherwise they are skipped). */
  updateExisting: z.boolean().default(false),
  /** Rate used to value SYP opening costs and balances (default: current rate). */
  rateE4: z.number().int().positive().nullable().optional(),
});
export type ImportOptions = z.infer<typeof importOptions>;

export interface RowResult {
  readonly row: number;
  readonly action: 'create' | 'update' | 'skip' | 'error';
  readonly errors: string[];
  readonly code: string;
}

interface ItemRow {
  code: string;
  nameAr: string;
  nameEn: string | null;
  barcode: string | null;
  unit: string;
  category: string | null;
  currency: 'USD' | 'SYP';
  costE4: number | null;
  priceE4: number | null;
  qtyE3: number | null;
  minQtyE3: number | null;
}

function cell(row: readonly string[], mapping: Record<string, number>, field: string): string {
  const i = mapping[field];
  return i === undefined ? '' : (row[i] ?? '').trim();
}

function parseCurrency(text: string, fallback: 'USD' | 'SYP'): 'USD' | 'SYP' | null {
  const t = normalizeArabic(text);
  if (!t) return fallback;
  if (['usd', '$', 'دولار', 'dollar'].some((k) => t.includes(normalizeArabic(k)))) return 'USD';
  if (['syp', 'sp', 'ل.س', 'ليره', 'ل س'].some((k) => t.includes(normalizeArabic(k)))) return 'SYP';
  return null;
}

/** Parse an amount into e4 of the currency's major unit, honouring old-pound files. */
function amountE4(text: string, currency: 'USD' | 'SYP', sypUnit: 'old' | 'new'): number | null | 'invalid' {
  if (!text) return null;
  const v = parseDecimal(text, 4);
  if (v === null || v < 0n) return 'invalid';
  const scaled = currency === 'SYP' && sypUnit === 'old' ? (v + 50n) / 100n : v; // old pounds -> new pounds
  return Number(scaled);
}

function parseItemRow(row: readonly string[], o: ImportOptions): { value: ItemRow | null; errors: string[] } {
  const errors: string[] = [];
  const code = cell(row, o.mapping, 'code');
  const nameAr = cell(row, o.mapping, 'nameAr');
  if (!code) errors.push('import.err.code_missing');
  if (!nameAr) errors.push('import.err.name_missing');
  const currency = parseCurrency(cell(row, o.mapping, 'currency'), o.defaultCurrency);
  if (!currency) errors.push('import.err.currency');
  const cur = currency ?? o.defaultCurrency;
  const cost = amountE4(cell(row, o.mapping, 'cost'), cur, o.sypUnit);
  const price = amountE4(cell(row, o.mapping, 'price'), cur, o.sypUnit);
  if (cost === 'invalid') errors.push('import.err.cost');
  if (price === 'invalid') errors.push('import.err.price');
  const qtyText = cell(row, o.mapping, 'quantity');
  const qty = qtyText ? parseDecimal(qtyText, 3) : null;
  if (qtyText && qty === null) errors.push('import.err.quantity');
  const minText = cell(row, o.mapping, 'minQty');
  const minQ = minText ? parseDecimal(minText, 3) : null;
  if (minText && (minQ === null || minQ < 0n)) errors.push('import.err.min_qty');
  if (errors.length) return { value: null, errors };
  return {
    value: {
      code,
      nameAr,
      nameEn: cell(row, o.mapping, 'nameEn') || null,
      barcode: cell(row, o.mapping, 'barcode') || null,
      unit: cell(row, o.mapping, 'unit') || 'قطعة',
      category: cell(row, o.mapping, 'category') || null,
      currency: cur,
      costE4: cost as number | null,
      priceE4: price as number | null,
      qtyE3: qty === null ? null : Number(qty),
      minQtyE3: minQ === null ? null : Number(minQ),
    },
    errors,
  };
}

interface PartyRow {
  code: string;
  nameAr: string;
  nameEn: string | null;
  phone: string | null;
  address: string | null;
  balanceUsd: number | null;
  balanceSyp: number | null;
  creditLimitUsd: number | null;
}

function parsePartyRow(row: readonly string[], o: ImportOptions): { value: PartyRow | null; errors: string[] } {
  const errors: string[] = [];
  const code = cell(row, o.mapping, 'code');
  const nameAr = cell(row, o.mapping, 'nameAr');
  if (!code) errors.push('import.err.code_missing');
  if (!nameAr) errors.push('import.err.name_missing');
  const money = (field: string, scale: number) => {
    const t = cell(row, o.mapping, field);
    if (!t) return null;
    const v = parseDecimal(t, scale);
    if (v === null) {
      errors.push(`import.err.${field}`);
      return null;
    }
    return Number(v);
  };
  const usd = money('balanceUsd', 2);
  const syp = money('balanceSyp', o.sypUnit === 'old' ? 0 : 2);
  const limit = money('creditLimitUsd', 2);
  if (errors.length) return { value: null, errors };
  return { value: { code, nameAr, nameEn: cell(row, o.mapping, 'nameEn') || null, phone: cell(row, o.mapping, 'phone') || null, address: cell(row, o.mapping, 'address') || null, balanceUsd: usd, balanceSyp: syp, creditLimitUsd: limit }, errors };
}

/* ---------------- Dry run and import ---------------- */

export interface ImportReport {
  readonly rows: RowResult[];
  readonly summary: { create: number; update: number; skip: number; error: number };
}

function summarise(rows: RowResult[]): ImportReport {
  const summary = { create: 0, update: 0, skip: 0, error: 0 };
  for (const r of rows) summary[r.action] += 1;
  return { rows, summary };
}

function existingCodes(ctx: AppContext, target: ImportOptions['target']): Map<string, string> {
  const rows =
    target === 'items'
      ? ctx.db.select({ id: items.id, code: items.code }).from(items).where(isNull(items.deletedAt)).all()
      : ctx.db.select({ id: parties.id, code: parties.code }).from(parties).where(isNull(parties.deletedAt)).all();
  return new Map(rows.map((r) => [r.code, r.id]));
}

export async function dryRunImport(ctx: AppContext, file: string, raw: unknown): Promise<ImportReport> {
  ctx.require('import.run');
  const o = importOptions.parse(raw);
  const sheet = (await readImportFile(file)).sheets.find((s) => s.name === o.sheet);
  if (!sheet) throw new AppError('errors.not_found');
  const existing = existingCodes(ctx, o.target);
  const seenCodes = new Set<string>();
  const seenBarcodes = new Set<string>();
  const results = sheet.rows.map((row, i): RowResult => {
    const parsed = o.target === 'items' ? parseItemRow(row, o) : parsePartyRow(row, o);
    const code = cell(row, o.mapping, 'code');
    const errors = [...parsed.errors];
    if (code && seenCodes.has(code)) errors.push('import.err.duplicate_code');
    seenCodes.add(code);
    if (o.target === 'items' && parsed.value) {
      const bc = (parsed.value as ItemRow).barcode;
      if (bc && seenBarcodes.has(bc)) errors.push('import.err.duplicate_barcode');
      if (bc) seenBarcodes.add(bc);
      if ((parsed.value as ItemRow).priceE4 === null) errors.push('import.warn.no_price');
    }
    if (errors.some((e) => e.startsWith('import.err'))) return { row: i + 2, action: 'error', errors, code };
    const exists = existing.has(code);
    return { row: i + 2, action: exists ? (o.updateExisting ? 'update' : 'skip') : 'create', errors, code };
  });
  return summarise(results);
}

export async function runImport(ctx: AppContext, file: string, raw: unknown, onProgress?: (done: number, total: number) => void): Promise<ImportReport> {
  const o = importOptions.parse(raw);
  const report = await dryRunImport(ctx, file, o);
  const sheet = (await readImportFile(file)).sheets.find((s) => s.name === o.sheet);
  if (!sheet) throw new AppError('errors.not_found');
  const rate = o.rateE4 ?? requireRate(ctx).rateE4;
  const priceLevelId = o.priceLevelId ?? getShopSetting(ctx, 'sales.defaultPriceLevelId');
  const existing = existingCodes(ctx, o.target);
  const categoryIds = new Map<string, string>();
  const openingStock: { itemId: string; deltaQtyE3: number; costUsd: number }[] = [];
  const openingBalances: { kind: 'receivable' | 'payable'; partyId: string; currency: 'USD' | 'SYP'; amount: number }[] = [];

  const categoryFor = (name: string): string => {
    const key = normalizeArabic(name);
    const cached = categoryIds.get(key);
    if (cached) return cached;
    const found = ctx.db.select().from(categories).where(isNull(categories.deletedAt)).all().find((c) => normalizeArabic(c.nameAr) === key);
    const id = found?.id ?? ctx.repo.insert('categories', { parentId: null, nameAr: name, nameEn: null, sort: 0 }).id;
    categoryIds.set(key, id);
    return id;
  };

  const BATCH = 500;
  for (let start = 0; start < sheet.rows.length; start += BATCH) {
    ctx.repo.tx(() => {
      for (let i = start; i < Math.min(start + BATCH, sheet.rows.length); i++) {
        const r = report.rows[i] as RowResult;
        if (r.action === 'error' || r.action === 'skip') continue;
        const row = sheet.rows[i] as string[];
        if (o.target === 'items') {
          const v = parseItemRow(row, o).value as ItemRow;
          const id = r.action === 'update' ? existing.get(v.code) : undefined;
          const categoryId = v.category ? categoryFor(v.category) : null;
          const itemId = id
            ? updateImportedItem(ctx, id, v, categoryId, priceLevelId)
            : saveItem(ctx, {
                code: v.code,
                nameAr: v.nameAr,
                nameEn: v.nameEn,
                categoryId,
                minQtyE3: v.minQtyE3,
                units: [{ nameAr: v.unit, factorE3: 1000, isBase: true, barcodes: v.barcode ? [v.barcode] : [] }],
                prices: v.priceE4 !== null ? [{ unitIndex: 0, priceLevelId, currency: v.currency, priceE4: v.priceE4 }] : [],
              });
          if (r.action === 'create' && v.qtyE3 !== null && v.qtyE3 !== 0) {
            const unitCost = v.costE4 ?? 0;
            const totalMinor = Number((BigInt(unitCost) * BigInt(Math.abs(v.qtyE3)) + 50_000n) / 100_000n);
            const usd = v.currency === 'USD' ? totalMinor : convert({ currency: 'SYP', minor: totalMinor }, 'USD', rate).minor;
            openingStock.push({ itemId, deltaQtyE3: v.qtyE3, costUsd: v.qtyE3 > 0 ? usd : 0 });
          }
        } else {
          const v = parsePartyRow(row, o).value as PartyRow;
          const id = r.action === 'update' ? existing.get(v.code) : undefined;
          const partyId = savePartyRow(ctx, { ...(id ? { id } : {}), code: v.code, nameAr: v.nameAr, nameEn: v.nameEn, phone: v.phone, address: v.address, kind: o.target === 'customers' ? 'customer' : 'supplier', creditLimitUsd: v.creditLimitUsd });
          const kind = o.target === 'customers' ? 'receivable' : 'payable';
          if (r.action === 'create') {
            if (v.balanceUsd) openingBalances.push({ kind, partyId, currency: 'USD', amount: v.balanceUsd });
            if (v.balanceSyp) openingBalances.push({ kind, partyId, currency: 'SYP', amount: v.balanceSyp });
          }
        }
      }
    });
    onProgress?.(Math.min(start + BATCH, sheet.rows.length), sheet.rows.length);
  }

  const positive = openingStock.filter((l) => l.deltaQtyE3 > 0);
  if (positive.length) postAdjustmentDocument(ctx, { kind: 'opening', warehouseId: o.warehouseId ?? null, lines: positive, notes: `import ${path.basename(file)}` }, null, 'opening_stock', { tracking: 'skip' });
  const negative = openingStock.filter((l) => l.deltaQtyE3 < 0).map((l) => ({ itemId: l.itemId, deltaQtyE3: l.deltaQtyE3 }));
  if (negative.length) postAdjustmentDocument(ctx, { kind: 'adjustment', warehouseId: o.warehouseId ?? null, lines: negative, notes: `import ${path.basename(file)} (negative stock)` }, null, 'stock_adjustment', { tracking: 'skip' });
  if (openingBalances.length) postOpeningBalancesDocument(ctx, { lines: openingBalances, rateE4: rate, notes: `import ${path.basename(file)}` });
  ctx.audit('import.run', { details: { target: o.target, file: path.basename(file), ...report.summary } });
  return report;
}

/**
 * Update an existing item from an import row WITHOUT touching its other units, barcodes or
 * price levels: names, category, minimum, base-unit barcode (added) and base-unit price.
 */
function updateImportedItem(ctx: AppContext, id: string, v: ItemRow, categoryId: string | null, priceLevelId: string): string {
  const d = getItem(ctx, id);
  const units = d.units.map((u) => ({
    id: u.id,
    nameAr: u.nameAr,
    nameEn: u.nameEn,
    factorE3: u.factorE3,
    isBase: u.isBase,
    barcodes: u.isBase && v.barcode && !u.barcodes.includes(v.barcode) ? [...u.barcodes, v.barcode] : u.barcodes,
  }));
  const baseIndex = units.findIndex((u) => u.isBase);
  const prices = d.prices
    .filter((p) => !(v.priceE4 !== null && p.unitId === units[baseIndex]?.id && p.priceLevelId === priceLevelId))
    .map((p) => ({ unitIndex: units.findIndex((u) => u.id === p.unitId), priceLevelId: p.priceLevelId, currency: p.currency, priceE4: p.priceE4 }))
    .filter((p) => p.unitIndex >= 0);
  if (v.priceE4 !== null) prices.push({ unitIndex: baseIndex, priceLevelId, currency: v.currency, priceE4: v.priceE4 });
  return saveItem(ctx, {
    id,
    code: d.item.code,
    nameAr: v.nameAr,
    nameEn: v.nameEn ?? d.item.nameEn,
    categoryId: categoryId ?? d.item.categoryId,
    taxBps: d.item.taxBps,
    minQtyE3: v.minQtyE3 ?? d.item.minQtyE3,
    maxQtyE3: d.item.maxQtyE3,
    active: d.item.active,
    notes: d.item.notes,
    units,
    prices,
  });
}
