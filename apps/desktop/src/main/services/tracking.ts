/**
 * Batches, expiry dates and serial numbers (DECISIONS T38–T41).
 *
 * Tracking lives on document lines (`batch_no`, `expiry_date`, `serial_no`); there are no extra
 * tables, so nothing changes in sync. Stock of a batch or a serial is the sum of the stock
 * movements of the lines that carry it (`stock_movements.line_id` → `document_lines.id`), so a
 * transfer moves a batch or serial between warehouses through its one line. Cost stays per item
 * (weighted average): batches do not carry their own cost.
 *
 * One batch per line. Serial numbers: one per piece, newline-separated in `serial_no`.
 * Expiry dates are UTC midnight of the day, epoch milliseconds.
 */
import { z } from 'zod';
import { inArray } from 'drizzle-orm';
import { items } from '@azizpos/db/sqlite';
import { normalizeDigits } from '@azizpos/core';
import type { AppContext } from './context';
import { AppError } from './errors';

const SEP = '\n';
const PIECE = 1000;

/** Tracking fields a document line may carry (validated per item by `resolveTracking`). */
export const trackingFields = {
  batchNo: z.string().trim().max(60).nullable().optional(),
  expiryDate: z.number().int().nullable().optional(),
  serials: z.array(z.string().max(80)).max(1000).nullable().optional(),
};

/** Serials are compared case-insensitively, without spaces, with Latin digits. */
export function normalizeSerial(s: string): string {
  return normalizeDigits(s).replace(/\s+/g, '').toUpperCase();
}

export function splitSerials(text: string | null | undefined): string[] {
  return text ? text.split(SEP).filter(Boolean) : [];
}

export function joinSerials(list: readonly string[]): string | null {
  return list.length ? list.join(SEP) : null;
}

export interface TrackedLine {
  readonly itemId: string;
  /** Pieces moved by this line (base units e3, positive). */
  readonly baseQtyE3: number;
  /** 'in' adds stock to the warehouse, 'out' takes it away. */
  readonly direction: 'in' | 'out';
  readonly batchNo?: string | null;
  readonly expiryDate?: number | null;
  readonly serials?: readonly string[] | null;
}

export interface LineTracking {
  readonly batchNo: string | null;
  readonly expiryDate: number | null;
  readonly serialNo: string | null;
}

export interface ResolveOptions {
  /**
   * What to do with an outgoing serial this till does not have in stock: 'error' (back office),
   * or 'report' (a sale: the caller decides, e.g. asks for approval like negative stock).
   */
  readonly unknownSerial: 'error' | 'report';
}

export interface ResolvedTracking {
  readonly lines: LineTracking[];
  /** Outgoing serials not in stock in the warehouse (only with unknownSerial: 'report'). */
  readonly unknownSerials: string[];
}

export interface BatchStock {
  readonly batchNo: string;
  readonly expiryDate: number | null;
  readonly qtyE3: number;
}

/** Batches of an item with stock in a warehouse, first to expire first (FEFO). */
export function batchesInStock(ctx: AppContext, itemId: string, warehouseId: string): BatchStock[] {
  return ctx.sqlite
    .prepare(
      `SELECT dl.batch_no AS batchNo, MAX(dl.expiry_date) AS expiryDate, SUM(m.qty_e3) AS qtyE3
         FROM stock_movements m JOIN document_lines dl ON dl.id = m.line_id
        WHERE m.item_id = ? AND m.warehouse_id = ? AND dl.batch_no IS NOT NULL
        GROUP BY dl.batch_no HAVING SUM(m.qty_e3) > 0
        ORDER BY expiryDate IS NULL, expiryDate, batchNo`,
    )
    .all(itemId, warehouseId) as BatchStock[];
}

/** The expiry date last recorded for a batch of an item (any warehouse), if any. */
function knownExpiry(ctx: AppContext, itemId: string, batchNo: string): number | null {
  const r = ctx.sqlite.prepare('SELECT MAX(expiry_date) AS e FROM document_lines WHERE item_id = ? AND batch_no = ?').get(itemId, batchNo) as { e: number | null } | undefined;
  return r?.e ?? null;
}

/** Pieces of each serial of an item per warehouse (1 = in stock there, 0 = gone). */
function serialBalances(ctx: AppContext, itemId: string): Map<string, Map<string, number>> {
  const rows = ctx.sqlite
    .prepare(
      `SELECT dl.serial_no AS serials, m.warehouse_id AS warehouseId, m.qty_e3 AS qtyE3
         FROM stock_movements m JOIN document_lines dl ON dl.id = m.line_id
        WHERE m.item_id = ? AND dl.serial_no IS NOT NULL`,
    )
    .all(itemId) as { serials: string; warehouseId: string; qtyE3: number }[];
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const step = Math.sign(r.qtyE3);
    for (const s of splitSerials(r.serials)) {
      const byWh = out.get(s) ?? new Map<string, number>();
      byWh.set(r.warehouseId, (byWh.get(r.warehouseId) ?? 0) + step);
      out.set(s, byWh);
    }
  }
  return out;
}

/** Serial numbers of an item in stock: in one warehouse, or anywhere. */
export function serialsInStock(ctx: AppContext, itemId: string, warehouseId?: string | null): string[] {
  const out: string[] = [];
  for (const [s, byWh] of serialBalances(ctx, itemId)) {
    const n = warehouseId ? (byWh.get(warehouseId) ?? 0) : [...byWh.values()].reduce((a, b) => a + b, 0);
    if (n > 0) out.push(s);
  }
  return out.sort();
}

/**
 * Check and complete the tracking of a document's lines.
 *  - Batch items: an incoming line needs a batch number; an outgoing line without one takes the
 *    first batch to expire that has stock (FEFO). The expiry date of a known batch is filled in.
 *  - Serial items: whole pieces only, one serial per piece, no serial twice in a document; an
 *    incoming serial must not already be in stock; an outgoing one must be (see ResolveOptions).
 *  - Items without tracking keep no tracking data.
 */
export function resolveTracking(ctx: AppContext, lines: readonly TrackedLine[], warehouseId: string, opts: ResolveOptions = { unknownSerial: 'error' }): ResolvedTracking {
  const ids = [...new Set(lines.map((l) => l.itemId))];
  const rows = ids.length ? ctx.db.select({ id: items.id, code: items.code, trackBatches: items.trackBatches, trackSerials: items.trackSerials }).from(items).where(inArray(items.id, ids)).all() : [];
  const seen = new Set<string>();
  const balances = new Map<string, Map<string, Map<string, number>>>();
  const unknownSerials: string[] = [];

  const resolved = lines.map((l): LineTracking => {
    const item = rows.find((r) => r.id === l.itemId);
    if (!item) throw new AppError('errors.not_found');
    let batchNo: string | null = null;
    let expiryDate: number | null = null;
    let serialNo: string | null = null;

    if (item.trackBatches) {
      batchNo = l.batchNo?.trim() || null;
      if (!batchNo && l.direction === 'in') throw new AppError('errors.batch_required', { code: item.code });
      if (!batchNo) {
        const first = batchesInStock(ctx, item.id, warehouseId)[0];
        batchNo = first?.batchNo ?? null;
        expiryDate = first?.expiryDate ?? null;
      } else {
        expiryDate = l.expiryDate ?? knownExpiry(ctx, item.id, batchNo);
      }
    }

    if (item.trackSerials) {
      if (l.baseQtyE3 % PIECE !== 0) throw new AppError('errors.serial_whole_qty', { code: item.code });
      const list = (l.serials ?? []).map(normalizeSerial).filter(Boolean);
      const need = l.baseQtyE3 / PIECE;
      if (list.length !== need) throw new AppError('errors.serials_count', { code: item.code, need, got: list.length });
      if (!balances.has(item.id)) balances.set(item.id, serialBalances(ctx, item.id));
      const bal = balances.get(item.id)!;
      for (const s of list) {
        const key = `${item.id}|${s}`;
        if (seen.has(key)) throw new AppError('errors.serial_duplicate', { serial: s });
        seen.add(key);
        const byWh = bal.get(s);
        if (l.direction === 'in') {
          const anywhere = byWh ? [...byWh.values()].reduce((a, b) => a + b, 0) : 0;
          if (anywhere > 0) throw new AppError('errors.serial_in_stock', { serial: s });
        } else if ((byWh?.get(warehouseId) ?? 0) <= 0) {
          if (opts.unknownSerial === 'error') throw new AppError('errors.serial_not_in_stock', { serial: s });
          unknownSerials.push(s);
        }
      }
      serialNo = joinSerials(list);
    }
    return { batchNo, expiryDate, serialNo };
  });
  return { lines: resolved, unknownSerials };
}

/** Where a serial number has been: every document line that carried it, oldest first. */
export function serialHistory(ctx: AppContext, serial: string) {
  const s = normalizeSerial(serial);
  if (!s) return [];
  const rows = ctx.sqlite
    .prepare(
      `SELECT d.id AS documentId, d.doc_date AS date, d.number AS number, d.type AS type, i.code AS code, i.name_ar AS item,
              pa.name_ar AS party, w.name_ar AS warehouse
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id
         LEFT JOIN items i ON i.id = dl.item_id LEFT JOIN parties pa ON pa.id = d.party_id LEFT JOIN warehouses w ON w.id = d.warehouse_id
        WHERE dl.serial_no IS NOT NULL AND instr(char(10) || dl.serial_no || char(10), char(10) || ? || char(10)) > 0
        ORDER BY d.doc_date, d.rowid`,
    )
    .all(s) as { documentId: string; date: number; number: string; type: string; code: string; item: string; party: string | null; warehouse: string | null }[];
  return rows.map((r) => ({ ...r, serial: s }));
}

/** "Batch: B12 · Expiry: 2027-03-01" and "Serial no.: X1, X2", printed under a line. */
export function trackingDetails(l: { batchNo: string | null; expiryDate: number | null; serialNo: string | null }, L: { readonly batch: string; readonly expiry: string; readonly serial: string }): string[] {
  const out: string[] = [];
  if (l.batchNo) out.push(`${L.batch}: ${l.batchNo}${l.expiryDate !== null ? ` · ${L.expiry}: ${new Date(l.expiryDate).toISOString().slice(0, 10)}` : ''}`);
  const serials = splitSerials(l.serialNo);
  if (serials.length) out.push(`${L.serial}: ${serials.join(', ')}`);
  return out;
}

/** What the document screens offer for an item: its batches and serials in stock in a warehouse. */
export function trackingStock(ctx: AppContext, itemId: string, warehouseId: string) {
  return { batches: batchesInStock(ctx, itemId, warehouseId), serials: serialsInStock(ctx, itemId, warehouseId) };
}

/** Every batch with stock: item, warehouse, quantity and days left before it expires. */
export function batchStockReport(ctx: AppContext, opts: { warehouseId?: string | null; asOf: number }) {
  const rows = ctx.sqlite
    .prepare(
      `SELECT i.code AS code, i.name_ar AS item, dl.batch_no AS batchNo, MAX(dl.expiry_date) AS expiryDate, w.name_ar AS warehouse, SUM(m.qty_e3) AS qty
         FROM stock_movements m JOIN document_lines dl ON dl.id = m.line_id JOIN items i ON i.id = m.item_id
         LEFT JOIN warehouses w ON w.id = m.warehouse_id
        WHERE dl.batch_no IS NOT NULL ${opts.warehouseId ? 'AND m.warehouse_id = ?' : ''}
        GROUP BY m.item_id, m.warehouse_id, dl.batch_no HAVING SUM(m.qty_e3) > 0
        ORDER BY expiryDate IS NULL, expiryDate, i.code, dl.batch_no`,
    )
    .all(...(opts.warehouseId ? [opts.warehouseId] : [])) as { code: string; item: string; batchNo: string; expiryDate: number | null; warehouse: string | null; qty: number }[];
  const today = localDay(opts.asOf);
  return rows.map((r) => ({ ...r, daysLeft: r.expiryDate === null ? null : Math.floor((r.expiryDate - today) / DAY) }));
}

const DAY = 86_400_000;

/** Today's local calendar date as UTC midnight, the form expiry dates are stored in. */
export function localDay(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}
