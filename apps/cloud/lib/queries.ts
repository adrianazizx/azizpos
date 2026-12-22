/**
 * Read-only queries for the dashboard (Postgres, the shop's day in Damascus time). Money stays in
 * integer minor units until formatting. The numbers follow the till's own reports
 * (apps/desktop/src/main/services/{dashboard,reports,costs,parties}.ts) so both show the same;
 * apps/desktop/test/cloud-dashboard.test.ts checks them against a till.
 *
 * Every function takes the database as its first argument (tests pass their own pool).
 */
import type { Pool } from 'pg';
import {
  ageBalance, averageUnitCost, costPerBaseUnit, DEFAULT_PRICE_ROUNDING, divRound, itemIdFromPriceCheck, normalizeDigits, overdueOf, priceVsCost, searchTokens, sellingUnitPrice,
  type PriceRounding, type PriceVsCost, type UnitAmount,
} from '@azizpos/core';
import { RETAIL_PRICE_LEVEL_ID } from '@azizpos/db/constants';
import { freshnessOf, priceTrust, type Freshness } from './freshness';
import { dayOf, foldSql, LINE_USD, SHOP_TZ, SIGN } from './sqlparts';

export type Db = Pick<Pool, 'query'>;
type Currency = 'USD' | 'SYP';

const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const SALES = `('sales_invoice','sales_return')`;

/* ---------------- Sales by day ---------------- */

export interface DaySales {
  readonly day: string;
  readonly salesUsd: number;
  readonly creditUsd: number;
  readonly invoices: number;
  readonly returns: number;
}

/** The last `days` days up to the day of `now`, oldest first, every day present. */
export async function salesByDay(db: Db, now: number, days: number): Promise<DaySales[]> {
  const r = await db.query(
    `WITH t AS (SELECT ${dayOf('$2::bigint', '$1')} AS today),
          d AS (SELECT ${dayOf('doc_date', '$1')} AS day, type, total_usd, debt_usd FROM documents
                 WHERE type IN ${SALES} AND doc_date >= $2::bigint - ($3::bigint + 2) * 86400000 AND doc_date < $2::bigint + 2 * 86400000)
     SELECT g.day::date::text AS day,
            COALESCE(SUM(CASE d.type WHEN 'sales_return' THEN -d.total_usd ELSE d.total_usd END), 0)::bigint AS sales,
            COALESCE(SUM(CASE d.type WHEN 'sales_invoice' THEN d.debt_usd ELSE 0 END), 0)::bigint AS credit,
            COUNT(*) FILTER (WHERE d.type = 'sales_invoice')::int AS invoices,
            COUNT(*) FILTER (WHERE d.type = 'sales_return')::int AS returns
       FROM t CROSS JOIN generate_series(t.today - ($3::int - 1), t.today, interval '1 day') AS g(day)
       LEFT JOIN d ON d.day = g.day::date
      GROUP BY g.day ORDER BY g.day`,
    [SHOP_TZ, now, days],
  );
  return r.rows.map((x) => ({ day: x.day as string, salesUsd: n(x.sales), creditUsd: n(x.credit), invoices: n(x.invoices), returns: n(x.returns) }));
}

/** Sales, cost and profit of one day from the document lines (the till's `profit_by_item` totals). */
async function dayProfit(db: Db, now: number): Promise<{ sales: number; cost: number }> {
  const r = await db.query(
    `SELECT COALESCE(SUM(${SIGN} * ${LINE_USD}), 0)::bigint AS sales, COALESCE(SUM(${SIGN} * dl.cost_usd), 0)::bigint AS cost
       FROM document_lines dl JOIN documents d ON d.id = dl.document_id
      WHERE d.type IN ${SALES} AND ${dayOf('d.doc_date', '$1')} = ${dayOf('$2::bigint', '$1')}`,
    [SHOP_TZ, now],
  );
  return { sales: n(r.rows[0]?.sales), cost: n(r.rows[0]?.cost) };
}

/* ---------------- One day, one invoice ---------------- */

export interface InvoiceRow {
  readonly id: string;
  readonly type: 'sales_invoice' | 'sales_return';
  readonly number: string | null;
  readonly at: number;
  readonly currency: Currency;
  readonly total: number;
  readonly totalUsd: number;
  readonly debtUsd: number;
  readonly customer: string | null;
  readonly cashier: string | null;
  readonly items: number;
}

export interface DayDetail {
  readonly salesUsd: number;
  readonly invoices: number;
  readonly returns: number;
  readonly creditUsd: number;
  /** Null without the `costs` area. */
  readonly profitUsd: number | null;
  readonly cashiers: readonly { readonly name: string; readonly invoices: number; readonly salesUsd: number }[];
  /** The newest `limit`; the numbers above count all. */
  readonly rows: readonly InvoiceRow[];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s: string): boolean => DAY_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** The invoices and returns of one shop day ("YYYY-MM-DD"), newest first (DECISIONS T90). */
export async function dayDetail(db: Db, day: string, opts: { costs: boolean; limit?: number }): Promise<DayDetail> {
  // A wide window by the clock so the index is used, then the shop's own calendar day.
  const noon = Date.parse(`${day}T12:00:00Z`);
  const where = `d.type IN ${SALES} AND d.doc_date BETWEEN $2::bigint - 129600000 AND $2::bigint + 129600000 AND ${dayOf('d.doc_date', '$1')} = $3::date`;
  const [r, c, p] = await Promise.all([
    db.query(
      `SELECT d.id, d.type, d.number, d.doc_date, d.currency, d.total, d.total_usd, d.debt_usd, pa.name_ar AS customer, u.display_name AS cashier,
              (SELECT COUNT(*) FROM document_lines dl WHERE dl.document_id = d.id)::int AS items
         FROM documents d LEFT JOIN parties pa ON pa.id = d.party_id LEFT JOIN users u ON u.id = d.user_id
        WHERE ${where} ORDER BY d.doc_date DESC, d.id DESC LIMIT $4`,
      [SHOP_TZ, noon, day, opts.limit ?? 300],
    ),
    db.query(
      `SELECT COALESCE(u.display_name, '') AS name, COUNT(*) FILTER (WHERE d.type = 'sales_invoice')::int AS invoices, COUNT(*) FILTER (WHERE d.type = 'sales_return')::int AS returns,
              SUM(${SIGN} * d.total_usd)::bigint AS sales, COALESCE(SUM(CASE d.type WHEN 'sales_invoice' THEN d.debt_usd ELSE 0 END), 0)::bigint AS credit
         FROM documents d LEFT JOIN users u ON u.id = d.user_id WHERE ${where} GROUP BY 1 ORDER BY 4 DESC`,
      [SHOP_TZ, noon, day],
    ),
    opts.costs
      ? db.query(`SELECT COALESCE(SUM(${SIGN} * (${LINE_USD} - dl.cost_usd)), 0)::bigint AS profit FROM document_lines dl JOIN documents d ON d.id = dl.document_id WHERE ${where}`, [SHOP_TZ, noon, day])
      : null,
  ]);
  const sum = (k: string) => c.rows.reduce((a, x) => a + n(x[k]), 0);
  return {
    salesUsd: sum('sales'),
    invoices: sum('invoices'),
    returns: sum('returns'),
    creditUsd: sum('credit'),
    profitUsd: p ? n(p.rows[0]?.profit) : null,
    cashiers: c.rows.map((x) => ({ name: x.name as string, invoices: n(x.invoices), salesUsd: n(x.sales) })),
    rows: r.rows.map((x) => ({
      id: x.id as string,
      type: x.type as InvoiceRow['type'],
      number: (x.number as string | null) ?? null,
      at: n(x.doc_date),
      currency: x.currency as Currency,
      total: n(x.total),
      totalUsd: n(x.total_usd),
      debtUsd: Math.abs(n(x.debt_usd)),
      customer: (x.customer as string | null) ?? null,
      cashier: (x.cashier as string | null) ?? null,
      items: n(x.items),
    })),
  };
}

export interface InvoiceDetail extends InvoiceRow {
  readonly rateE4: number;
  readonly discounts: number;
  readonly partyId: string | null;
  readonly notes: string | null;
  readonly original: { readonly id: string; readonly number: string | null } | null;
  readonly returnedBy: readonly { readonly id: string; readonly number: string | null }[];
  readonly lines: readonly { readonly name: string; readonly nameEn: string | null; readonly code: string; readonly unit: string | null; readonly qtyE3: number; readonly unitPriceE4: number; readonly net: number; readonly profitUsd: number | null }[];
  /** Money in (+) and out (-) of the drawer, per payment. */
  readonly payments: readonly { readonly currency: Currency; readonly minor: number }[];
  readonly profitUsd: number | null;
}

/** One sales invoice or return with its lines (DECISIONS T90). Costs only for users who may see them. */
export async function invoiceDetail(db: Db, id: string, opts: { costs: boolean }): Promise<InvoiceDetail | null> {
  const r = await db.query(
    `SELECT d.*, pa.name_ar AS customer, u.display_name AS cashier, o.number AS original_number
       FROM documents d LEFT JOIN parties pa ON pa.id = d.party_id LEFT JOIN users u ON u.id = d.user_id LEFT JOIN documents o ON o.id = d.original_document_id
      WHERE d.id = $1 AND d.type IN ${SALES}`,
    [id],
  );
  const d = r.rows[0] as Record<string, unknown> | undefined;
  if (!d) return null;
  const [lr, pr, br] = await Promise.all([
    db.query(
      `SELECT dl.qty_e3, dl.unit_price_e4, dl.net, dl.cost_usd, ${LINE_USD} AS usd, i.name_ar, i.name_en, i.code, iu.name_ar AS unit
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id LEFT JOIN items i ON i.id = dl.item_id LEFT JOIN item_units iu ON iu.id = dl.unit_id
        WHERE dl.document_id = $1 ORDER BY dl.line_no`,
      [id],
    ),
    // Sales rows are stored "tender in, change out"; a return's are negated (the till's documents.ts `cashIn`).
    db.query(`SELECT currency, SUM(CASE kind WHEN 'change' THEN -amount ELSE amount END)::bigint AS amount FROM document_payments WHERE document_id = $1 GROUP BY currency ORDER BY currency DESC`, [id]),
    db.query(`SELECT id, number FROM documents WHERE original_document_id = $1 ORDER BY doc_date`, [id]),
  ]);
  const sign = d.type === 'sales_return' ? -1 : 1;
  const lines = lr.rows.map((x) => ({
    name: (x.name_ar as string | null) ?? '',
    nameEn: (x.name_en as string | null) ?? null,
    code: (x.code as string | null) ?? '',
    unit: (x.unit as string | null) ?? null,
    qtyE3: n(x.qty_e3),
    unitPriceE4: n(x.unit_price_e4),
    net: n(x.net),
    profitUsd: opts.costs ? sign * (n(x.usd) - n(x.cost_usd)) : null,
  }));
  return {
    id,
    type: d.type as InvoiceRow['type'],
    number: (d.number as string | null) ?? null,
    at: n(d.doc_date),
    currency: d.currency as Currency,
    total: n(d.total),
    totalUsd: n(d.total_usd),
    debtUsd: Math.abs(n(d.debt_usd)),
    customer: (d.customer as string | null) ?? null,
    cashier: (d.cashier as string | null) ?? null,
    items: lines.length,
    rateE4: n(d.rate_e4),
    discounts: n(d.line_discounts) + n(d.invoice_discount),
    partyId: (d.party_id as string | null) ?? null,
    notes: (d.notes as string | null) ?? null,
    original: d.original_document_id ? { id: d.original_document_id as string, number: (d.original_number as string | null) ?? null } : null,
    returnedBy: br.rows.map((x) => ({ id: x.id as string, number: (x.number as string | null) ?? null })),
    lines,
    payments: pr.rows.map((x) => ({ currency: x.currency as Currency, minor: n(x.amount) })).filter((x) => x.minor !== 0),
    profitUsd: opts.costs ? lines.reduce((a, l) => a + (l.profitUsd ?? 0), 0) : null,
  };
}

/* ---------------- Cash and shifts (owner) ---------------- */

export interface CashBoxRow {
  readonly id: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly currency: Currency;
  readonly amount: number;
}

export interface ShiftRow {
  readonly id: string;
  readonly till: string;
  readonly openedAt: number;
  readonly closedAt: number | null;
  readonly openedBy: string | null;
  readonly closedBy: string | null;
  readonly salesUsd: number;
  readonly invoices: number;
  /** What was counted against what should have been there, once closed. */
  readonly counts: readonly { readonly currency: Currency; readonly counted: number; readonly expected: number; readonly variance: number }[];
  /** How many times the count was checked against the drawer before closing (T83): more than once is worth a question. */
  readonly checks: number;
}

export interface Cash {
  readonly boxes: readonly CashBoxRow[];
  readonly shifts: readonly ShiftRow[];
}

/** What every cash box holds, and the last shifts with their differences (DECISIONS T90). */
export async function cashOverview(db: Db, limit = 20): Promise<Cash> {
  const [b, s] = await Promise.all([
    db.query(
      `SELECT cb.id, cb.name_ar, cb.name_en, cb.currency, COALESCE(SUM(jl.amount), 0)::bigint AS amount
         FROM cash_boxes cb LEFT JOIN journal_lines jl ON jl.cash_box_id = cb.id
        WHERE cb.deleted_at IS NULL AND cb.active GROUP BY cb.id ORDER BY cb.kind DESC, cb.name_ar, cb.currency DESC`,
    ),
    db.query(
      `SELECT s.id, s.opened_at, s.closed_at, dv.name AS till, uo.display_name AS opened_by, uc.display_name AS closed_by,
              COALESCE(x.sales, 0)::bigint AS sales, COALESCE(x.invoices, 0)::int AS invoices, COALESCE(k.n, 0)::int AS checks,
              (SELECT json_agg(json_build_object('currency', c.currency, 'counted', c.counted, 'expected', c.expected, 'variance', c.variance) ORDER BY c.currency DESC) FROM cash_counts c WHERE c.shift_id = s.id AND c.kind = 'close') AS counts
         FROM (SELECT * FROM shifts WHERE deleted_at IS NULL ORDER BY opened_at DESC LIMIT $1) s
         LEFT JOIN devices dv ON dv.id = s.device_id LEFT JOIN users uo ON uo.id = s.user_id LEFT JOIN users uc ON uc.id = s.closed_by
         LEFT JOIN LATERAL (SELECT SUM(${SIGN} * d.total_usd) AS sales, COUNT(*) FILTER (WHERE d.type = 'sales_invoice') AS invoices FROM documents d WHERE d.shift_id = s.id AND d.type IN ${SALES}) x ON true
         LEFT JOIN (SELECT entity_id, COUNT(*) AS n FROM audit_log WHERE action = 'shift.count_check' GROUP BY entity_id) k ON k.entity_id = s.id
        ORDER BY s.opened_at DESC`,
      [limit],
    ),
  ]);
  return {
    boxes: b.rows.map((x) => ({ id: x.id as string, nameAr: x.name_ar as string, nameEn: x.name_en as string, currency: x.currency as Currency, amount: n(x.amount) })),
    shifts: s.rows.map((x) => ({
      id: x.id as string,
      till: (x.till as string | null) ?? '',
      openedAt: n(x.opened_at),
      closedAt: x.closed_at === null ? null : n(x.closed_at),
      openedBy: (x.opened_by as string | null) ?? null,
      closedBy: (x.closed_by as string | null) ?? null,
      salesUsd: n(x.sales),
      invoices: n(x.invoices),
      checks: n(x.checks),
      counts: ((x.counts as Record<string, unknown>[] | null) ?? []).map((c) => ({ currency: c.currency as Currency, counted: n(c.counted), expected: n(c.expected), variance: n(c.variance) })),
    })),
  };
}

/* ---------------- Stock ---------------- */

export interface StockRow {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly baseUnitAr: string | null;
  readonly baseUnitEn: string | null;
  readonly qtyE3: number;
  readonly minQtyE3: number | null;
  /** USD cents; only filled for users who may see costs. */
  readonly valueUsd: number | null;
  readonly active: boolean;
}

export type StockFilter = 'all' | 'low' | 'negative';

const STOCK_BASE = `SELECT i.id, i.code, i.name_ar, i.name_en, i.min_qty_e3, i.active,
         COALESCE(s.qty, 0)::bigint AS qty, COALESCE(s.value, 0)::bigint AS value, bu.name_ar AS unit_ar, bu.name_en AS unit_en
    FROM items i
    LEFT JOIN (SELECT item_id, SUM(qty_e3) AS qty, SUM(cost_usd) AS value FROM stock_movements GROUP BY item_id) s ON s.item_id = i.id
    LEFT JOIN LATERAL (SELECT u.name_ar, u.name_en FROM item_units u WHERE u.item_id = i.id AND u.is_base AND u.deleted_at IS NULL LIMIT 1) bu ON true
   WHERE i.deleted_at IS NULL`;

function stockRow(x: Record<string, unknown>, costs: boolean): StockRow {
  return {
    id: x.id as string,
    code: x.code as string,
    nameAr: x.name_ar as string,
    nameEn: (x.name_en as string | null) ?? null,
    baseUnitAr: (x.unit_ar as string | null) ?? null,
    baseUnitEn: (x.unit_en as string | null) ?? null,
    qtyE3: n(x.qty),
    minQtyE3: x.min_qty_e3 === null ? null : n(x.min_qty_e3),
    valueUsd: costs ? n(x.value) : null,
    active: x.active as boolean,
  };
}

/**
 * Items with their stock: everything, or only those under their minimum / below zero (active
 * items, like the till's low-stock reports). `q` matches a barcode, the start of a code, or every
 * word of the name (Arabic-normalised like the till's search).
 */
export async function stockList(db: Db, opts: { q?: string; filter?: StockFilter; costs: boolean; limit?: number }): Promise<{ rows: StockRow[]; valueUsd: number | null }> {
  const args: unknown[] = [];
  const where: string[] = [];
  if (opts.filter === 'low') where.push('i.active AND i.min_qty_e3 IS NOT NULL AND COALESCE(s.qty, 0) < i.min_qty_e3');
  if (opts.filter === 'negative') where.push('i.active AND COALESCE(s.qty, 0) < 0');
  const q = opts.q?.trim() ?? '';
  if (q) {
    // Codes typed on an Arabic keyboard come as Arabic-Indic digits.
    args.push(normalizeDigits(q));
    const raw = `$${args.length}`;
    const tokens = searchTokens(q);
    const nameConds = tokens.map((t) => {
      args.push(`%${t}%`);
      return `${foldSql(`i.name_ar || ' ' || COALESCE(i.name_en, '')`)} LIKE $${args.length}`;
    });
    where.push(
      `(EXISTS (SELECT 1 FROM barcodes b WHERE b.item_id = i.id AND b.barcode = ${raw} AND b.deleted_at IS NULL) OR lower(i.code) LIKE lower(${raw}) || '%'` +
        (nameConds.length ? ` OR (${nameConds.join(' AND ')})` : '') +
        ')',
    );
  }
  args.push(opts.limit ?? 200);
  const r = await db.query(`${STOCK_BASE} ${where.map((w) => `AND ${w}`).join(' ')} ORDER BY i.code LIMIT $${args.length}`, args);
  const rows = r.rows.map((x) => stockRow(x, opts.costs));
  let valueUsd: number | null = null;
  if (opts.costs && !q && (opts.filter ?? 'all') === 'all') {
    const v = await db.query(`SELECT COALESCE(SUM(m.cost_usd), 0)::bigint AS v FROM stock_movements m JOIN items i ON i.id = m.item_id WHERE i.deleted_at IS NULL`);
    valueUsd = n(v.rows[0]?.v);
  }
  return { rows, valueUsd };
}

/**
 * A scanned or typed code: a shelf label's price-check link (T79), else the barcode's item and
 * unit, else an item with exactly that code.
 */
export async function findCode(db: Db, code: string): Promise<{ itemId: string; unitId: string | null } | null> {
  const linked = itemIdFromPriceCheck(code);
  if (linked) {
    const r = await db.query(`SELECT id FROM items WHERE id = $1 AND deleted_at IS NULL`, [linked]);
    return r.rows[0] ? { itemId: linked, unitId: null } : null;
  }
  const c = normalizeDigits(code.trim());
  if (!c) return null;
  const b = await db.query(
    `SELECT b.item_id, b.unit_id FROM barcodes b JOIN items i ON i.id = b.item_id WHERE b.barcode = $1 AND b.deleted_at IS NULL AND i.deleted_at IS NULL ORDER BY i.active DESC LIMIT 1`,
    [c],
  );
  if (b.rows[0]) return { itemId: b.rows[0].item_id as string, unitId: b.rows[0].unit_id as string };
  const i = await db.query(`SELECT id FROM items WHERE lower(code) = lower($1) AND deleted_at IS NULL LIMIT 1`, [c]);
  return i.rows[0] ? { itemId: i.rows[0].id as string, unitId: null } : null;
}

/* ---------------- One item ---------------- */

export interface ItemUnit {
  readonly id: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly factorE3: number;
  readonly isBase: boolean;
  readonly barcodes: string[];
}

export interface ItemPrice {
  readonly unitId: string;
  readonly levelId: string;
  readonly levelAr: string;
  readonly levelEn: string;
  readonly currency: Currency;
  readonly priceE4: number;
  /** The price in each currency at the rate, as the till charges it on a sale in that currency; null without a rate. */
  readonly syp: UnitAmount | null;
  readonly usd: UnitAmount | null;
  /** Against last and average cost, for users who may see costs. */
  readonly vsCost: PriceVsCost | null;
}

export interface ItemDetail {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly categoryAr: string | null;
  readonly active: boolean;
  readonly minQtyE3: number | null;
  readonly maxQtyE3: number | null;
  readonly units: ItemUnit[];
  readonly stock: { readonly warehouseId: string; readonly nameAr: string; readonly nameEn: string; readonly qtyE3: number }[];
  readonly qtyE3: number;
  readonly prices: ItemPrice[];
  /** The retail (default level) price of the base unit, what a customer's scan shows in SYP; null when it has none. */
  readonly retail: { readonly syp: UnitAmount | null; readonly usd: UnitAmount | null } | null;
  /** Null for users who may not see costs. USD e4 per base unit; value in USD cents. */
  readonly costs: { readonly lastE4: number | null; readonly lastDate: number | null; readonly avgE4: number; readonly valueUsd: number } | null;
  readonly movements: { readonly date: number; readonly qtyE3: number; readonly number: string | null; readonly type: string; readonly warehouseAr: string | null }[];
}

export async function itemDetail(
  db: Db,
  id: string,
  opts: { costs: boolean; rateE4: number | null; priceRounding?: PriceRounding; retailLevelId?: string },
): Promise<ItemDetail | null> {
  const rounding = opts.priceRounding ?? DEFAULT_PRICE_ROUNDING;
  const retailLevelId = opts.retailLevelId ?? RETAIL_PRICE_LEVEL_ID;
  const ir = await db.query(
    `SELECT i.*, c.name_ar AS category_ar FROM items i LEFT JOIN categories c ON c.id = i.category_id WHERE i.id = $1 AND i.deleted_at IS NULL`,
    [id],
  );
  const it = ir.rows[0] as Record<string, unknown> | undefined;
  if (!it) return null;
  const [ur, br, sr, pr, mr] = await Promise.all([
    db.query(`SELECT id, name_ar, name_en, factor_e3, is_base FROM item_units WHERE item_id = $1 AND deleted_at IS NULL ORDER BY is_base DESC, factor_e3, sort`, [id]),
    db.query(`SELECT unit_id, barcode FROM barcodes WHERE item_id = $1 AND deleted_at IS NULL ORDER BY barcode`, [id]),
    db.query(
      `SELECT w.id, w.name_ar, w.name_en, w.active, COALESCE(SUM(m.qty_e3), 0)::bigint AS qty
         FROM warehouses w LEFT JOIN stock_movements m ON m.warehouse_id = w.id AND m.item_id = $1
        WHERE w.deleted_at IS NULL GROUP BY w.id ORDER BY w.code`,
      [id],
    ),
    db.query(
      `SELECT p.unit_id, p.price_level_id, p.currency, p.price_e4, pl.name_ar, pl.name_en
         FROM prices p JOIN price_levels pl ON pl.id = p.price_level_id
        WHERE p.item_id = $1 AND p.deleted_at IS NULL AND pl.deleted_at IS NULL ORDER BY pl.sort, p.currency`,
      [id],
    ),
    db.query(
      `SELECT m.doc_date, m.qty_e3, d.number, d.type, w.name_ar AS warehouse
         FROM stock_movements m JOIN documents d ON d.id = m.document_id LEFT JOIN warehouses w ON w.id = m.warehouse_id
        WHERE m.item_id = $1 ORDER BY m.doc_date DESC, m.id DESC LIMIT 10`,
      [id],
    ),
  ]);
  const units: ItemUnit[] = ur.rows.map((u) => ({
    id: u.id as string,
    nameAr: u.name_ar as string,
    nameEn: (u.name_en as string | null) ?? null,
    factorE3: n(u.factor_e3),
    isBase: u.is_base as boolean,
    barcodes: br.rows.filter((b) => b.unit_id === u.id).map((b) => b.barcode as string),
  }));
  const stock = sr.rows.filter((w) => w.active || n(w.qty) !== 0).map((w) => ({ warehouseId: w.id as string, nameAr: w.name_ar as string, nameEn: w.name_en as string, qtyE3: n(w.qty) }));
  const qtyE3 = sr.rows.reduce((a, w) => a + n(w.qty), 0);

  let costs: ItemDetail['costs'] = null;
  if (opts.costs) {
    // The newest cost document (purchase or opening stock), as in the till's costSummaries.
    const lr = await db.query(
      `SELECT d.doc_date, SUM(dl.cost_usd)::bigint AS cost, SUM(dl.base_qty_e3)::bigint AS qty
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id
        WHERE d.type IN ('purchase_invoice','opening_stock') AND dl.base_qty_e3 > 0 AND dl.item_id = $1
        GROUP BY d.id, d.doc_date ORDER BY d.doc_date DESC, d.id DESC LIMIT 1`,
      [id],
    );
    const vr = await db.query(`SELECT COALESCE(SUM(qty_e3), 0)::bigint AS qty, COALESCE(SUM(cost_usd), 0)::bigint AS value FROM stock_movements WHERE item_id = $1`, [id]);
    const last = lr.rows[0] ? costPerBaseUnit(n(lr.rows[0].cost), n(lr.rows[0].qty)) : null;
    const value = n(vr.rows[0]?.value);
    // With nothing on hand the till falls back to its last average; the cloud keeps no such cache, so the last cost.
    const avg = averageUnitCost({ qtyE3: n(vr.rows[0]?.qty), valueMinor: value, lastUnitCostE4: last?.e4 ?? 0 });
    costs = { lastE4: last?.e4 ?? null, lastDate: lr.rows[0] ? n(lr.rows[0].doc_date) : null, avgE4: avg.e4, valueUsd: value };
  }
  const factorOf = new Map(units.map((u) => [u.id, u.factorE3]));
  const prices: ItemPrice[] = pr.rows.map((p) => {
    const price = { currency: p.currency as Currency, e4: n(p.price_e4) };
    const vsCost =
      costs && (price.currency === 'USD' || opts.rateE4)
        ? priceVsCost({ price, rateE4: opts.rateE4 ?? 0, factorE3: factorOf.get(p.unit_id as string) ?? 1000, lastBaseE4: costs.lastE4, avgBaseE4: costs.avgE4 || null })
        : null;
    const both = bothCurrencies(price, opts.rateE4, rounding);
    return { unitId: p.unit_id as string, levelId: p.price_level_id as string, levelAr: p.name_ar as string, levelEn: p.name_en as string, currency: price.currency, priceE4: price.e4, syp: both.SYP, usd: both.USD, vsCost };
  });
  const baseId = units.find((u) => u.isBase)?.id;
  const retail = prices.find((p) => p.unitId === baseId && p.levelId === retailLevelId);
  return {
    id,
    code: it.code as string,
    nameAr: it.name_ar as string,
    nameEn: (it.name_en as string | null) ?? null,
    categoryAr: (it.category_ar as string | null) ?? null,
    active: it.active as boolean,
    minQtyE3: it.min_qty_e3 === null ? null : n(it.min_qty_e3),
    maxQtyE3: it.max_qty_e3 === null ? null : n(it.max_qty_e3),
    units,
    stock,
    qtyE3,
    prices,
    retail: retail ? { syp: retail.syp, usd: retail.usd } : null,
    costs,
    movements: mr.rows.map((m) => ({ date: n(m.doc_date), qtyE3: n(m.qty_e3), number: (m.number as string | null) ?? null, type: m.type as string, warehouseAr: (m.warehouse as string | null) ?? null })),
  };
}

/* ---------------- Debts ---------------- */

export interface DebtRow {
  readonly partyId: string;
  readonly name: string;
  readonly phone: string | null;
  readonly role: 'receivable' | 'payable';
  readonly currency: Currency;
  readonly balance: number;
  /** Older than 60 days. */
  readonly overdue: number;
}

/** What customers owe and what is owed to suppliers, per party and currency (the till's ageing reports). */
export async function debts(db: Db, now: number): Promise<DebtRow[]> {
  const r = await db.query(
    `SELECT jl.party_id, p.name_ar, p.phone, a.role, jl.currency, jl.amount, jl.entry_date
       FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id JOIN parties p ON p.id = jl.party_id
      WHERE a.role IN ('receivable','payable') AND jl.entry_date <= $1
      ORDER BY jl.entry_date, jl.server_seq NULLS LAST, jl.id`,
    [now],
  );
  const groups = new Map<string, { partyId: string; name: string; phone: string | null; role: 'receivable' | 'payable'; currency: Currency; lines: { amount: number; date: number }[] }>();
  for (const x of r.rows) {
    const key = `${x.role}|${x.party_id}|${x.currency}`;
    let g = groups.get(key);
    if (!g) {
      g = { partyId: x.party_id as string, name: x.name_ar as string, phone: (x.phone as string | null) ?? null, role: x.role, currency: x.currency, lines: [] };
      groups.set(key, g);
    }
    g.lines.push({ amount: n(x.amount), date: n(x.entry_date) });
  }
  const out: DebtRow[] = [];
  for (const g of groups.values()) {
    const aged = ageBalance(g.lines, g.role === 'receivable' ? 1 : -1, now);
    if (aged) out.push({ partyId: g.partyId, name: g.name, phone: g.phone, role: g.role, currency: g.currency, balance: aged.balance, overdue: overdueOf(aged) });
  }
  return out.sort((a, b) => (a.role === b.role ? b.balance - a.balance : a.role === 'receivable' ? -1 : 1));
}

export interface StatementLine {
  readonly date: number;
  readonly number: string | null;
  readonly type: string | null;
  readonly memo: string | null;
  readonly debit: number;
  readonly credit: number;
  readonly balance: number;
}

export interface PartyDetail {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly kind: 'customer' | 'supplier' | 'both';
  readonly phone: string | null;
  readonly creditLimitUsd: number | null;
  /** One statement per ledger and currency the party has lines in; the newest `limit` lines, balance over all. */
  readonly statements: { readonly role: 'receivable' | 'payable'; readonly currency: Currency; readonly closing: number; readonly lines: StatementLine[]; readonly more: boolean }[];
}

/** A party's statements with a running balance (the till's `partyStatement`). */
export async function partyDetail(db: Db, id: string, limit = 50): Promise<PartyDetail | null> {
  const pr = await db.query(`SELECT * FROM parties WHERE id = $1 AND deleted_at IS NULL`, [id]);
  const p = pr.rows[0] as Record<string, unknown> | undefined;
  if (!p) return null;
  const lr = await db.query(
    `SELECT a.role, jl.currency, jl.entry_date, jl.amount, d.number, d.type, COALESCE(jl.memo, je.memo) AS memo
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
       LEFT JOIN documents d ON d.id = je.document_id
      WHERE jl.party_id = $1 AND a.role IN ('receivable','payable')
      ORDER BY jl.entry_date, jl.server_seq NULLS LAST, jl.id`,
    [id],
  );
  const by = new Map<string, { role: 'receivable' | 'payable'; currency: Currency; lines: StatementLine[]; balance: number }>();
  for (const x of lr.rows) {
    const key = `${x.role}|${x.currency}`;
    let s = by.get(key);
    if (!s) {
      s = { role: x.role, currency: x.currency, lines: [], balance: 0 };
      by.set(key, s);
    }
    const amount = n(x.amount);
    s.balance += amount;
    s.lines.push({ date: n(x.entry_date), number: (x.number as string | null) ?? null, type: (x.type as string | null) ?? null, memo: (x.memo as string | null) ?? null, debit: amount > 0 ? amount : 0, credit: amount < 0 ? -amount : 0, balance: s.balance });
  }
  return {
    id,
    code: p.code as string,
    nameAr: p.name_ar as string,
    nameEn: (p.name_en as string | null) ?? null,
    kind: p.kind as PartyDetail['kind'],
    phone: (p.phone as string | null) ?? null,
    creditLimitUsd: p.credit_limit_usd === null ? null : n(p.credit_limit_usd),
    statements: [...by.values()]
      .sort((a, b) => (a.role === b.role ? (a.currency === 'USD' ? -1 : 1) : a.role === 'receivable' ? -1 : 1))
      .map((s) => ({ role: s.role, currency: s.currency, closing: s.balance, lines: s.lines.slice(-limit).reverse(), more: s.lines.length > limit })),
  };
}

/* ---------------- Today ---------------- */

export interface Today {
  readonly day: string;
  /** Null without the `sales` area. */
  readonly sales: { readonly salesUsd: number; readonly invoices: number; readonly returns: number; readonly averageUsd: number | null; readonly creditUsd: number; readonly days: DaySales[] } | null;
  /** Null without `costs` (and `sales`). */
  readonly profit: { readonly profitUsd: number; readonly marginBps: number | null } | null;
  /** Null without `stock`. */
  readonly stock: { readonly low: number; readonly negative: number; readonly lowItems: { readonly id: string; readonly code: string; readonly name: string; readonly qtyE3: number; readonly minQtyE3: number }[] } | null;
  /** Null without `debts`. */
  readonly debts: { readonly receivables: Record<Currency, number>; readonly overdue: Record<Currency, number>; readonly customersOwing: number } | null;
}

/** The owner's "Today" (the till's Home screen), cut to the areas the user may see. */
export async function today(db: Db, now: number, may: { sales: boolean; costs: boolean; stock: boolean; debts: boolean }): Promise<Today> {
  const days = may.sales ? await salesByDay(db, now, 14) : [];
  const t = days.at(-1) ?? null;
  let profit: Today['profit'] = null;
  if (may.sales && may.costs) {
    const p = await dayProfit(db, now);
    const profitUsd = p.sales - p.cost;
    profit = { profitUsd, marginBps: p.sales ? Number(divRound(BigInt(profitUsd) * 10_000n, BigInt(p.sales), 'down')) : null };
  }
  let stock: Today['stock'] = null;
  if (may.stock) {
    const [low, neg] = await Promise.all([stockList(db, { filter: 'low', costs: false, limit: 1000 }), stockList(db, { filter: 'negative', costs: false, limit: 1000 })]);
    stock = {
      low: low.rows.length,
      negative: neg.rows.length,
      lowItems: low.rows
        .map((r) => ({ id: r.id, code: r.code, name: r.nameAr, qtyE3: r.qtyE3, minQtyE3: r.minQtyE3 ?? 0 }))
        .sort((a, b) => b.minQtyE3 - b.qtyE3 - (a.minQtyE3 - a.qtyE3))
        .slice(0, 5),
    };
  }
  let debtsOut: Today['debts'] = null;
  if (may.debts) {
    const rows = (await debts(db, now)).filter((r) => r.role === 'receivable');
    const sum = (pick: (r: DebtRow) => number) => ({ USD: rows.filter((r) => r.currency === 'USD').reduce((a, r) => a + pick(r), 0), SYP: rows.filter((r) => r.currency === 'SYP').reduce((a, r) => a + pick(r), 0) });
    debtsOut = { receivables: sum((r) => r.balance), overdue: sum((r) => r.overdue), customersOwing: new Set(rows.map((r) => r.partyId)).size };
  }
  const dayR = await db.query(`SELECT ${dayOf('$2::bigint', '$1')}::text AS day`, [SHOP_TZ, now]);
  return {
    day: dayR.rows[0].day as string,
    sales: t
      ? { salesUsd: t.salesUsd, invoices: t.invoices, returns: t.returns, averageUsd: t.invoices > 0 ? Number(divRound(BigInt(t.salesUsd), BigInt(t.invoices))) : null, creditUsd: t.creditUsd, days }
      : null,
    profit,
    stock,
    debts: debtsOut,
  };
}

/* ---------------- Rates, devices, conflicts, settings ---------------- */

export async function rates(db: Db, limit = 50) {
  const r = await db.query(
    `SELECT r.rate_e4, r.effective_at, r.note, u.display_name FROM exchange_rates r LEFT JOIN users u ON u.id = r.set_by WHERE r.kind = 'single' ORDER BY r.effective_at DESC LIMIT $1`,
    [limit],
  );
  return r.rows.map((x) => ({ rateE4: n(x.rate_e4), at: n(x.effective_at), note: x.note as string | null, by: x.display_name as string | null }));
}

export async function devices(db: Db) {
  const r = await db.query(`SELECT * FROM device_credentials ORDER BY code`);
  return r.rows.map((x) => ({
    deviceId: x.device_id as string,
    name: x.name as string,
    code: x.code as string,
    lastSeenAt: x.last_seen_at === null ? null : n(x.last_seen_at),
    lastPushAt: x.last_push_at === null ? null : n(x.last_push_at),
    pending: n(x.pending_reported),
    revokedAt: x.revoked_at === null ? null : n(x.revoked_at),
    appVersion: x.app_version as string | null,
  }));
}

/** How old the numbers are: from the last contact of every till (DECISIONS T87). */
export async function freshness(db: Db, now: number): Promise<Freshness> {
  const r = await db.query(`SELECT name, code, GREATEST(last_seen_at, last_push_at, last_pull_at) AS at, revoked_at FROM device_credentials ORDER BY code`);
  return freshnessOf(r.rows.map((x) => ({ name: x.name as string, code: x.code as string, at: x.at === null ? null : n(x.at), revoked: x.revoked_at !== null })), now);
}

export async function conflicts(db: Db) {
  const r = await db.query(`SELECT kind, entity, entity_id, details, created_at, resolved_at FROM sync_conflicts ORDER BY created_at DESC LIMIT 200`);
  return r.rows.map((x) => ({ kind: x.kind as string, entity: x.entity as string, entityId: x.entity_id as string, details: x.details as Record<string, unknown> | null, at: n(x.created_at), resolved: x.resolved_at !== null }));
}

export interface ShopSettings {
  readonly sypUnit: 'new' | 'old';
  readonly name: string;
  /** The till's default (retail) price level: what a walk-in customer pays. */
  readonly retailLevelId: string;
  /** How a USD price is rounded when charged in SYP (the till's `currency.priceRounding`). */
  readonly priceRounding: PriceRounding;
}

const SETTING_KEYS = ['currency.sypUnit', 'shop.nameAr', 'sales.defaultPriceLevelId', 'currency.priceRounding'];

/** The shop settings the dashboard needs, with the till's defaults for any never saved (services/settings.ts SHOP_DEFAULTS). */
export async function shopSettings(db: Db): Promise<ShopSettings> {
  const r = await db.query(`SELECT key, value FROM settings WHERE key = ANY($1::text[]) AND deleted_at IS NULL`, [SETTING_KEYS]);
  const get = (k: string) => {
    const v = r.rows.find((x) => x.key === k)?.value as { v?: unknown } | undefined;
    return v && typeof v === 'object' && 'v' in v ? v.v : v;
  };
  const level = get('sales.defaultPriceLevelId');
  const rounding = get('currency.priceRounding') as Partial<PriceRounding> | undefined;
  const validRounding = !!rounding && Number.isSafeInteger(rounding.stepMinor) && (rounding.stepMinor as number) > 0 && (rounding.mode === 'nearest' || rounding.mode === 'up');
  return {
    sypUnit: get('currency.sypUnit') === 'old' ? 'old' : 'new',
    name: (get('shop.nameAr') as string | undefined) ?? '',
    retailLevelId: typeof level === 'string' && level ? level : RETAIL_PRICE_LEVEL_ID,
    priceRounding: validRounding ? { stepMinor: rounding.stepMinor as number, mode: rounding.mode as PriceRounding['mode'] } : DEFAULT_PRICE_ROUNDING,
  };
}

/**
 * The rate in force, as the till picks it (services/rates.ts `currentRate`): the newest rate set
 * at or before `now`; if a till with a wrong clock set every rate "in the future", the newest one.
 */
export async function currentRate(db: Db, now: number): Promise<{ rateE4: number; at: number } | null> {
  const due = await db.query(
    `SELECT rate_e4, effective_at FROM exchange_rates WHERE kind = 'single' AND effective_at <= $1 AND deleted_at IS NULL ORDER BY effective_at DESC, id DESC LIMIT 1`,
    [now],
  );
  const row = due.rows[0] ?? (await db.query(`SELECT rate_e4, effective_at FROM exchange_rates WHERE kind = 'single' ORDER BY effective_at DESC LIMIT 1`)).rows[0];
  return row ? { rateE4: n(row.rate_e4), at: n(row.effective_at) } : null;
}

/** A price in both currencies at the rate, each as the till would charge it on a sale in that currency (`sellingUnitPrice`). */
export function bothCurrencies(price: UnitAmount, rateE4: number | null, rounding: PriceRounding): { SYP: UnitAmount | null; USD: UnitAmount | null } {
  const at = (c: 'USD' | 'SYP') => (price.currency === c ? price : rateE4 ? sellingUnitPrice(price, c, rateE4, rounding) : null);
  return { SYP: at('SYP'), USD: at('USD') };
}

/* ---------------- Customer price check (public) ---------------- */

export type PublicPrice =
  /** `doubt`: no till has reached the cloud for a while, so the price may have changed (T87). */
  | { readonly status: 'ok'; readonly nameAr: string; readonly unitAr: string; readonly syp: UnitAmount; readonly doubt: boolean }
  /** No retail price for the base unit, no rate yet for a USD price, or the shop has been offline too long to say. */
  | { readonly status: 'noPrice'; readonly nameAr: string; readonly unitAr: string }
  /** No such item, deleted or inactive (the till would not sell it). */
  | { readonly status: 'missing' };

/**
 * What a customer's scan of a shelf label shows (DECISIONS T79): the item's retail price for its
 * base unit, in SYP only (the law), at the rate in force, exactly as the till charges it on an
 * SYP sale. Nothing else about the item leaves the database: no USD, cost, stock or code.
 */
export async function publicPrice(db: Db, itemId: string, now: number): Promise<PublicPrice> {
  const ir = await db.query(
    `SELECT i.name_ar, u.id AS unit_id, u.name_ar AS unit_ar
       FROM items i JOIN item_units u ON u.item_id = i.id AND u.is_base AND u.deleted_at IS NULL
      WHERE i.id = $1 AND i.deleted_at IS NULL AND i.active
      ORDER BY u.sort, u.id LIMIT 1`,
    [itemId],
  );
  const it = ir.rows[0];
  if (!it) return { status: 'missing' };
  const named = { nameAr: it.name_ar as string, unitAr: it.unit_ar as string };
  const [s, rate, f] = await Promise.all([shopSettings(db), currentRate(db, now), freshness(db, now)]);
  const trust = priceTrust(f, now);
  if (trust === 'ask') return { status: 'noPrice', ...named };
  const pr = await db.query(
    `SELECT currency, price_e4 FROM prices WHERE item_id = $1 AND unit_id = $2 AND price_level_id = $3 AND deleted_at IS NULL ORDER BY id LIMIT 1`,
    [itemId, it.unit_id, s.retailLevelId],
  );
  const p = pr.rows[0];
  if (!p) return { status: 'noPrice', ...named };
  const syp = bothCurrencies({ currency: p.currency as Currency, e4: n(p.price_e4) }, rate?.rateE4 ?? null, s.priceRounding).SYP;
  return syp ? { status: 'ok', ...named, syp, doubt: trust === 'doubt' } : { status: 'noPrice', ...named };
}
