/**
 * Reports (spec §11). Every report returns typed columns and rows so the screen can render,
 * total and export any of them the same way (Excel and PDF).
 *
 * Money views: 'usd' (the books), 'syp_doc' (SYP at each document's own rate) and
 * 'syp_at' (SYP at one chosen rate). All arithmetic is integer SQL.
 */
import { z } from 'zod';
import { ageBalance, convert, convertUnit, priceImpact, unitMargin } from '@azizpos/core';
import type { AppContext } from './context';
import { AppError } from './errors';
import { partyStatement } from './parties';
import { unrealisedDifferences } from './vouchers';
import { requireRate } from './rates';
import { getShopSetting } from './settings';
import { LINE_USD, OPERATING_EXPENSE, SIGN } from './sqlparts';
import { collectedByDay } from './collectedProfit';
import { costChanges } from './costs';
import { batchStockReport, serialHistory } from './tracking';

export type ColumnKind = 'text' | 'date' | 'datetime' | 'money' | 'qty' | 'int' | 'bps' | 'rate' | 'unit_amount';

export interface Column {
  readonly key: string;
  /** i18n key for the header. */
  readonly label: string;
  readonly kind: ColumnKind;
  /** For money columns: fixed currency, or a row key holding the currency. */
  readonly currency?: 'USD' | 'SYP' | { readonly field: string };
  readonly total?: boolean;
  /** For a document number: the row key holding that document's id (the screen opens the document). */
  readonly documentIdField?: string;
  /** For a party name: the row key holding the party's id (the screen opens the party's page). */
  readonly partyIdField?: string;
}

/** The document-number column; its rows carry the document id in `documentIdField`. */
const numberColumn = (documentIdField = 'documentId'): Column => ({ key: 'number', label: 'reports.col.number', kind: 'text', documentIdField });

export interface ReportResult {
  readonly id: string;
  readonly title: string;
  readonly columns: readonly Column[];
  readonly rows: readonly Record<string, unknown>[];
  readonly totals?: Record<string, number>;
  readonly notes?: readonly string[];
}

export const REPORT_IDS = [
  'sales_by_day',
  'sales_by_cashier',
  'sales_by_item',
  'sales_by_category',
  'sales_by_customer',
  'profit_by_item',
  'profit_collected',
  'stock_on_hand',
  'item_movement',
  'low_stock',
  'negative_stock',
  'batch_stock',
  'serial_history',
  'party_statement',
  'receivables_ageing',
  'payables_ageing',
  'cash_box_movement',
  'expenses',
  'trial_balance',
  'profit_and_loss',
  'balance_sheet',
  'exchange_realised',
  'exchange_unrealised',
  'price_impact',
  'cost_changes',
  'rate_history',
  'audit_log',
  'documents',
] as const;
export type ReportId = (typeof REPORT_IDS)[number];

export const reportParams = z.object({
  id: z.enum(REPORT_IDS),
  from: z.number().int().nullable().optional(),
  to: z.number().int().nullable().optional(),
  view: z.enum(['usd', 'syp_doc', 'syp_at']).default('usd'),
  viewRateE4: z.number().int().positive().nullable().optional(),
  itemId: z.string().nullable().optional(),
  partyId: z.string().nullable().optional(),
  currency: z.enum(['USD', 'SYP']).nullable().optional(),
  warehouseId: z.string().nullable().optional(),
  cashBoxId: z.string().nullable().optional(),
  documentType: z.string().nullable().optional(),
  /** Free text: the serial number for serial_history. */
  query: z.string().max(80).nullable().optional(),
  limit: z.number().int().min(1).max(100_000).default(10_000),
});
export type ReportParams = z.infer<typeof reportParams>;

const FAR_PAST = 0;
const FAR_FUTURE = 8_640_000_000_000_000;

/** SQL expression converting a USD-cents expression to the chosen view currency. */
function viewExpr(p: ReportParams, usdExpr: string, docRateExpr: string): { sql: string; currency: 'USD' | 'SYP'; args: number[] } {
  if (p.view === 'usd') return { sql: usdExpr, currency: 'USD', args: [] };
  if (p.view === 'syp_doc') return { sql: `((${usdExpr}) * ${docRateExpr} + 5000) / 10000`, currency: 'SYP', args: [] };
  const rate = p.viewRateE4;
  if (!rate) throw new AppError('errors.view_rate_required');
  return { sql: `((${usdExpr}) * ? + 5000) / 10000`, currency: 'SYP', args: [rate] };
}

function range(p: ReportParams): [number, number] {
  return [p.from ?? FAR_PAST, p.to ?? FAR_FUTURE];
}

function totalsOf(rows: readonly Record<string, unknown>[], columns: readonly Column[]): Record<string, number> {
  const t: Record<string, number> = {};
  // Columns whose currency varies per row are never totalled (USD and SYP must not be added).
  for (const c of columns) if (c.total && typeof c.currency !== 'object') t[c.key] = rows.reduce((a, r) => a + (Number(r[c.key]) || 0), 0);
  return t;
}

function result(id: string, columns: Column[], rows: Record<string, unknown>[], notes?: string[]): ReportResult {
  return { id, title: `reports.${id}`, columns, rows, totals: totalsOf(rows, columns), ...(notes ? { notes } : {}) };
}

function salesGrouped(ctx: AppContext, p: ReportParams, groupSql: string, labelSql: string, extraJoin = ''): Record<string, unknown>[] {
  const [from, to] = range(p);
  const v = viewExpr(p, `${SIGN} * ${LINE_USD}`, 'd.rate_e4');
  const cost = viewExpr(p, `${SIGN} * dl.cost_usd`, 'd.rate_e4');
  return ctx.sqlite
    .prepare(
      `SELECT ${groupSql} AS key, ${labelSql} AS label,
              COUNT(DISTINCT d.id) AS documents,
              SUM(${SIGN} * dl.base_qty_e3) AS qty,
              SUM(${v.sql}) AS sales,
              SUM(${cost.sql}) AS cost,
              SUM(${v.sql}) - SUM(${cost.sql}) AS profit
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id ${extraJoin}
        WHERE d.type IN ('sales_invoice','sales_return') AND d.doc_date BETWEEN ? AND ?
        GROUP BY ${groupSql} ORDER BY sales DESC LIMIT ?`,
    )
    .all(...v.args, ...cost.args, ...v.args, ...cost.args, from, to, p.limit) as Record<string, unknown>[];
}

function salesColumns(p: ReportParams, firstLabel: string, withQty = true, withCost = true, labelPartyField?: string): Column[] {
  const cur: 'USD' | 'SYP' = p.view === 'usd' ? 'USD' : 'SYP';
  return [
    { key: 'label', label: firstLabel, kind: 'text', ...(labelPartyField ? { partyIdField: labelPartyField } : {}) },
    { key: 'documents', label: 'reports.col.documents', kind: 'int', total: true },
    ...(withQty ? [{ key: 'qty', label: 'reports.col.qty', kind: 'qty' as const, total: true }] : []),
    { key: 'sales', label: 'reports.col.sales', kind: 'money', currency: cur, total: true },
    ...(withCost
      ? [
          { key: 'cost', label: 'reports.col.cost', kind: 'money' as const, currency: cur, total: true },
          { key: 'profit', label: 'reports.col.profit', kind: 'money' as const, currency: cur, total: true },
        ]
      : []),
  ];
}

export function runReport(ctx: AppContext, raw: unknown): ReportResult {
  ctx.require('reports.view');
  const p = reportParams.parse(raw);
  const [from, to] = range(p);
  const canSeeCost = ctx.can('cost.view');
  const financial = ['trial_balance', 'profit_and_loss', 'balance_sheet', 'exchange_realised', 'exchange_unrealised', 'expenses', 'cash_box_movement', 'profit_collected'];
  if (financial.includes(p.id)) ctx.require('reports.financial');
  if (p.id === 'audit_log') ctx.require('audit.view');

  switch (p.id) {
    case 'sales_by_day': {
      const v = viewExpr(p, `${SIGN.replace(/d\./g, '')} * total_usd`, 'rate_e4');
      const rows = ctx.sqlite
        .prepare(
          `SELECT date(doc_date / 1000, 'unixepoch', 'localtime') AS label, COUNT(*) AS documents,
                  SUM(${v.sql}) AS sales, SUM(CASE type WHEN 'sales_invoice' THEN debt_usd ELSE 0 END) AS credit
             FROM documents WHERE type IN ('sales_invoice','sales_return') AND doc_date BETWEEN ? AND ?
            GROUP BY label ORDER BY label LIMIT ?`,
        )
        .all(...v.args, from, to, p.limit) as Record<string, unknown>[];
      return result(p.id, [{ key: 'label', label: 'reports.col.date', kind: 'date' }, { key: 'documents', label: 'reports.col.documents', kind: 'int', total: true }, { key: 'sales', label: 'reports.col.sales', kind: 'money', currency: v.currency, total: true }, { key: 'credit', label: 'reports.col.credit_usd', kind: 'money', currency: 'USD', total: true }], rows);
    }
    case 'sales_by_cashier':
      return result(p.id, salesColumns(p, 'reports.col.cashier', false, canSeeCost), salesGrouped(ctx, p, 'd.user_id', 'u.display_name', 'LEFT JOIN users u ON u.id = d.user_id'));
    case 'sales_by_item':
      return result(p.id, salesColumns(p, 'reports.col.item', true, canSeeCost), salesGrouped(ctx, p, 'dl.item_id', "i.code || ' — ' || i.name_ar", 'LEFT JOIN items i ON i.id = dl.item_id'));
    case 'sales_by_category':
      return result(p.id, salesColumns(p, 'reports.col.category', true, canSeeCost), salesGrouped(ctx, p, 'i.category_id', "COALESCE(c.name_ar, '—')", 'LEFT JOIN items i ON i.id = dl.item_id LEFT JOIN categories c ON c.id = i.category_id'));
    case 'sales_by_customer':
      // `key` is the customer's id (null for walk-in sales): the name opens the customer's page.
      return result(p.id, salesColumns(p, 'reports.col.customer', false, canSeeCost, 'key'), salesGrouped(ctx, p, 'd.party_id', "COALESCE(pa.name_ar, '—')", 'LEFT JOIN parties pa ON pa.id = d.party_id'));
    case 'profit_by_item': {
      ctx.require('cost.view');
      const rows = salesGrouped(ctx, p, 'dl.item_id', "i.code || ' — ' || i.name_ar", 'LEFT JOIN items i ON i.id = dl.item_id').map((r) => ({
        ...r,
        marginBps: Number(r.sales) ? Math.trunc((Number(r.profit) * 10000) / Number(r.sales)) : 0,
      }));
      return result(p.id, [...salesColumns(p, 'reports.col.item'), { key: 'marginBps', label: 'reports.col.margin', kind: 'bps' }], rows);
    }
    case 'profit_collected': {
      // Profit when the money arrives, the cost of each invoice first (T92). A payment may settle invoices
      // of several rates, so there is no SYP view at the documents' rates: that view stays in USD.
      ctx.require('cost.view');
      const rate = p.view === 'syp_at' ? p.viewRateE4 : null;
      if (p.view === 'syp_at' && !rate) throw new AppError('errors.view_rate_required');
      const cur = rate ? ('SYP' as const) : ('USD' as const);
      const v = (usd: number) => (rate ? convert({ currency: 'USD', minor: usd }, 'SYP', rate).minor : usd);
      const rows = collectedByDay(ctx, from, to)
        .slice(0, p.limit)
        .map((d) => {
          const [atSale, debts, earned, expenses] = [v(d.atSaleUsd), v(d.debtsUsd), v(d.earnedUsd), v(d.expensesUsd)];
          return { label: d.day, cash: atSale + debts, earned, expenses, net: earned - expenses, atSale, debts, salesProfit: v(d.salesProfitUsd) };
        });
      const money = (key: string, label: string): Column => ({ key, label: `reports.col.${label}`, kind: 'money', currency: cur, total: true });
      return result(p.id, [
        { key: 'label', label: 'reports.col.date', kind: 'date' },
        money('cash', 'cash_received'),
        money('earned', 'profit_earned'),
        money('expenses', 'expenses'),
        money('net', 'net_profit'),
        money('atSale', 'paid_at_sale'),
        money('debts', 'debts_collected'),
        money('salesProfit', 'sales_profit'),
      ], rows);
    }
    case 'stock_on_hand': {
      const rows = ctx.sqlite
        .prepare(
          `SELECT i.code AS code, i.name_ar AS label, COALESCE(SUM(m.qty_e3), 0) AS qty, COALESCE(SUM(m.cost_usd), 0) AS value,
                  i.min_qty_e3 AS minQty
             FROM items i LEFT JOIN stock_movements m ON m.item_id = i.id ${p.warehouseId ? 'AND m.warehouse_id = ?' : ''}
            WHERE i.deleted_at IS NULL GROUP BY i.id ORDER BY i.code LIMIT ?`,
        )
        .all(...(p.warehouseId ? [p.warehouseId] : []), p.limit) as Record<string, unknown>[];
      const cols: Column[] = [{ key: 'code', label: 'reports.col.code', kind: 'text' }, { key: 'label', label: 'reports.col.item', kind: 'text' }, { key: 'qty', label: 'reports.col.qty', kind: 'qty', total: true }];
      if (canSeeCost) cols.push({ key: 'value', label: 'reports.col.value_usd', kind: 'money', currency: 'USD', total: true });
      return result(p.id, cols, rows);
    }
    case 'low_stock':
    case 'negative_stock': {
      const cond = p.id === 'low_stock' ? 'i.min_qty_e3 IS NOT NULL AND qty < i.min_qty_e3' : 'qty < 0';
      const rows = ctx.sqlite
        .prepare(
          `SELECT * FROM (SELECT i.code AS code, i.name_ar AS label, COALESCE(SUM(m.qty_e3), 0) AS qty, i.min_qty_e3 AS minQty, i.max_qty_e3 AS maxQty, i.min_qty_e3 AS min_qty_e3
             FROM items i LEFT JOIN stock_movements m ON m.item_id = i.id WHERE i.deleted_at IS NULL AND i.active = 1 GROUP BY i.id) i WHERE ${cond} ORDER BY code LIMIT ?`,
        )
        .all(p.limit) as Record<string, unknown>[];
      return result(p.id, [{ key: 'code', label: 'reports.col.code', kind: 'text' }, { key: 'label', label: 'reports.col.item', kind: 'text' }, { key: 'qty', label: 'reports.col.qty', kind: 'qty' }, { key: 'minQty', label: 'reports.col.min_qty', kind: 'qty' }, { key: 'maxQty', label: 'reports.col.max_qty', kind: 'qty' }], rows);
    }
    case 'item_movement': {
      if (!p.itemId) throw new AppError('errors.item_required');
      const raw = ctx.sqlite
        .prepare(
          `SELECT m.doc_date AS date, d.id AS documentId, d.number AS number, d.type AS type, w.name_ar AS warehouse, m.qty_e3 AS qty, m.cost_usd AS cost
             FROM stock_movements m JOIN documents d ON d.id = m.document_id LEFT JOIN warehouses w ON w.id = m.warehouse_id
            WHERE m.item_id = ? ${p.warehouseId ? 'AND m.warehouse_id = ?' : ''} ORDER BY m.doc_date, m.rowid`,
        )
        .all(p.itemId, ...(p.warehouseId ? [p.warehouseId] : [])) as { date: number; documentId: string; number: string; type: string; warehouse: string; qty: number; cost: number }[];
      let bal = 0;
      let val = 0;
      const rows = raw
        .map((r) => {
          bal += r.qty;
          val += r.cost;
          return { ...r, typeLabel: `documents.types.${r.type}`, in: r.qty > 0 ? r.qty : 0, out: r.qty < 0 ? -r.qty : 0, balance: bal, value: val };
        })
        .filter((r) => r.date >= from && r.date <= to);
      const cols: Column[] = [
        { key: 'date', label: 'reports.col.date', kind: 'datetime' },
        numberColumn(),
        { key: 'typeLabel', label: 'reports.col.type', kind: 'text' },
        { key: 'warehouse', label: 'reports.col.warehouse', kind: 'text' },
        { key: 'in', label: 'reports.col.in', kind: 'qty', total: true },
        { key: 'out', label: 'reports.col.out', kind: 'qty', total: true },
        { key: 'balance', label: 'reports.col.balance', kind: 'qty' },
      ];
      if (canSeeCost) cols.push({ key: 'value', label: 'reports.col.value_usd', kind: 'money', currency: 'USD' });
      return result(p.id, cols, rows);
    }
    case 'batch_stock': {
      const rows = batchStockReport(ctx, { warehouseId: p.warehouseId ?? null, asOf: ctx.now() }).map((r) => ({ ...r, expiry: r.expiryDate === null ? '' : new Date(r.expiryDate).toISOString().slice(0, 10) }));
      return result(p.id, [
        { key: 'code', label: 'reports.col.code', kind: 'text' },
        { key: 'item', label: 'reports.col.item', kind: 'text' },
        { key: 'batchNo', label: 'reports.col.batch', kind: 'text' },
        { key: 'expiry', label: 'reports.col.expiry', kind: 'date' },
        { key: 'daysLeft', label: 'reports.col.days_left', kind: 'int' },
        { key: 'warehouse', label: 'reports.col.warehouse', kind: 'text' },
        { key: 'qty', label: 'reports.col.qty', kind: 'qty', total: true },
      ], rows);
    }
    case 'serial_history': {
      const rows = serialHistory(ctx, p.query ?? '').map((r) => ({ ...r, typeLabel: `documents.types.${r.type}` }));
      return result(p.id, [
        { key: 'date', label: 'reports.col.date', kind: 'datetime' },
        numberColumn(),
        { key: 'typeLabel', label: 'reports.col.type', kind: 'text' },
        { key: 'serial', label: 'reports.col.serial', kind: 'text' },
        { key: 'item', label: 'reports.col.item', kind: 'text' },
        { key: 'party', label: 'reports.col.party', kind: 'text' },
        { key: 'warehouse', label: 'reports.col.warehouse', kind: 'text' },
      ], rows);
    }
    case 'party_statement': {
      if (!p.partyId || !p.currency) throw new AppError('errors.party_required');
      const st = partyStatement(ctx, { partyId: p.partyId, currency: p.currency, from: p.from ?? null, to: p.to ?? null });
      const rows = [
        { date: p.from ?? null, documentId: null, number: '', typeLabel: 'reports.opening_balance', memo: '', debit: 0, credit: 0, balance: st.opening },
        ...st.lines.map((l) => ({ ...l, typeLabel: l.type ? `documents.types.${l.type}` : '' })),
      ];
      return result(p.id, [
        { key: 'date', label: 'reports.col.date', kind: 'datetime' },
        numberColumn(),
        { key: 'typeLabel', label: 'reports.col.type', kind: 'text' },
        { key: 'memo', label: 'reports.col.memo', kind: 'text' },
        { key: 'debit', label: 'reports.col.debit', kind: 'money', currency: p.currency, total: true },
        { key: 'credit', label: 'reports.col.credit', kind: 'money', currency: p.currency, total: true },
        { key: 'balance', label: 'reports.col.balance', kind: 'money', currency: p.currency },
      ], rows);
    }
    case 'receivables_ageing':
    case 'payables_ageing':
      return ageing(ctx, p);
    case 'cash_box_movement': {
      const rows = ctx.sqlite
        .prepare(
          `SELECT jl.entry_date AS date, d.id AS documentId, d.number AS number, d.type AS type, cb.name_ar AS box, jl.currency AS currency,
                  CASE WHEN jl.amount > 0 THEN jl.amount ELSE 0 END AS inAmount, CASE WHEN jl.amount < 0 THEN -jl.amount ELSE 0 END AS outAmount, jl.usd AS usd
             FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id LEFT JOIN documents d ON d.id = je.document_id
             JOIN cash_boxes cb ON cb.id = jl.cash_box_id
            WHERE jl.entry_date BETWEEN ? AND ? ${p.cashBoxId ? 'AND jl.cash_box_id = ?' : ''} ORDER BY jl.entry_date LIMIT ?`,
        )
        .all(from, to, ...(p.cashBoxId ? [p.cashBoxId] : []), p.limit) as Record<string, unknown>[];
      return result(
        p.id,
        [
          { key: 'date', label: 'reports.col.date', kind: 'datetime' },
          numberColumn(),
          { key: 'typeLabel', label: 'reports.col.type', kind: 'text' },
          { key: 'box', label: 'reports.col.cash_box', kind: 'text' },
          { key: 'inAmount', label: 'reports.col.in', kind: 'money', currency: { field: 'currency' } },
          { key: 'outAmount', label: 'reports.col.out', kind: 'money', currency: { field: 'currency' } },
          { key: 'usd', label: 'reports.col.usd', kind: 'money', currency: 'USD', total: true },
        ],
        rows.map((r) => ({ ...r, typeLabel: r.type ? `documents.types.${String(r.type)}` : '' })),
      );
    }
    case 'expenses': {
      const v = viewExpr(p, 'jl.usd', 'jl.rate_e4');
      const rows = ctx.sqlite
        .prepare(
          `SELECT a.code AS code, a.name_ar AS label, SUM(${v.sql}) AS amount FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
            JOIN journal_entries je ON je.id = jl.entry_id LEFT JOIN documents d ON d.id = je.document_id
            WHERE ${OPERATING_EXPENSE} AND jl.entry_date BETWEEN ? AND ? GROUP BY a.id ORDER BY a.code`,
        )
        .all(...v.args, from, to) as Record<string, unknown>[];
      return result(p.id, [{ key: 'code', label: 'reports.col.code', kind: 'text' }, { key: 'label', label: 'reports.col.account', kind: 'text' }, { key: 'amount', label: 'reports.col.amount', kind: 'money', currency: v.currency, total: true }], rows);
    }
    case 'trial_balance': {
      const rows = ctx.sqlite
        .prepare(
          `SELECT a.code AS code, a.name_ar AS label, a.type AS type,
                  SUM(CASE WHEN jl.usd > 0 THEN jl.usd ELSE 0 END) AS debit, SUM(CASE WHEN jl.usd < 0 THEN -jl.usd ELSE 0 END) AS credit,
                  SUM(jl.usd) AS balance,
                  SUM(CASE WHEN jl.currency = 'SYP' THEN jl.amount ELSE 0 END) AS sypAmount
             FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
            WHERE jl.entry_date <= ? GROUP BY a.id ORDER BY a.code`,
        )
        .all(to) as Record<string, unknown>[];
      return result(p.id, [
        { key: 'code', label: 'reports.col.code', kind: 'text' },
        { key: 'label', label: 'reports.col.account', kind: 'text' },
        { key: 'debit', label: 'reports.col.debit', kind: 'money', currency: 'USD', total: true },
        { key: 'credit', label: 'reports.col.credit', kind: 'money', currency: 'USD', total: true },
        { key: 'balance', label: 'reports.col.balance', kind: 'money', currency: 'USD', total: true },
        { key: 'sypAmount', label: 'reports.col.syp_amount', kind: 'money', currency: 'SYP' },
      ], rows);
    }
    case 'profit_and_loss': {
      const v = viewExpr(p, '-jl.usd', 'jl.rate_e4');
      const rows = ctx.sqlite
        .prepare(
          `SELECT a.code AS code, a.name_ar AS label, a.type AS type, SUM(${v.sql}) AS amount FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
            JOIN journal_entries je ON je.id = jl.entry_id LEFT JOIN documents d ON d.id = je.document_id
            WHERE a.type IN ('income','expense') AND jl.entry_date BETWEEN ? AND ? AND (d.type IS NULL OR d.type <> 'year_end_closing')
            GROUP BY a.id HAVING SUM(jl.usd) <> 0 ORDER BY a.code`,
        )
        .all(...v.args, from, to) as Record<string, unknown>[];
      const net = rows.reduce((a, r) => a + Number(r.amount), 0);
      return { ...result(p.id, [{ key: 'code', label: 'reports.col.code', kind: 'text' }, { key: 'label', label: 'reports.col.account', kind: 'text' }, { key: 'amount', label: 'reports.col.amount', kind: 'money', currency: v.currency, total: true }], rows), notes: [`net:${net}`] };
    }
    case 'balance_sheet': {
      const rows = ctx.sqlite
        .prepare(
          `SELECT a.code AS code, a.name_ar AS label, a.type AS type, SUM(jl.usd) AS balance FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
            WHERE jl.entry_date <= ? AND a.type IN ('asset','liability','equity') GROUP BY a.id HAVING SUM(jl.usd) <> 0 ORDER BY a.code`,
        )
        .all(to) as Record<string, unknown>[];
      const earnings = ctx.sqlite.prepare(`SELECT COALESCE(SUM(jl.usd),0) AS e FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id WHERE a.type IN ('income','expense') AND jl.entry_date <= ?`).get(to) as { e: number };
      rows.push({ code: '', label: 'reports.current_earnings', type: 'equity', balance: earnings.e });
      return result(p.id, [{ key: 'code', label: 'reports.col.code', kind: 'text' }, { key: 'label', label: 'reports.col.account', kind: 'text' }, { key: 'balance', label: 'reports.col.balance', kind: 'money', currency: 'USD', total: true }], rows);
    }
    case 'exchange_realised': {
      const rows = ctx.sqlite
        .prepare(
          `SELECT jl.entry_date AS date, d.id AS documentId, d.number AS number, d.type AS type, -jl.usd AS gain FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
            JOIN journal_entries je ON je.id = jl.entry_id LEFT JOIN documents d ON d.id = je.document_id
            WHERE a.role = 'exchange_differences' AND (d.type IS NULL OR d.type <> 'revaluation') AND jl.entry_date BETWEEN ? AND ? ORDER BY jl.entry_date`,
        )
        .all(from, to) as Record<string, unknown>[];
      return result(p.id, [{ key: 'date', label: 'reports.col.date', kind: 'datetime' }, numberColumn(), { key: 'typeLabel', label: 'reports.col.type', kind: 'text' }, { key: 'gain', label: 'reports.col.gain_usd', kind: 'money', currency: 'USD', total: true }], rows.map((r) => ({ ...r, typeLabel: `documents.types.${String(r.type)}` })));
    }
    case 'exchange_unrealised': {
      const u = unrealisedDifferences(ctx, p.viewRateE4 ?? undefined);
      const rows = u.targets.map((t) => ({ label: t.name, kind: `reports.kind.${t.role}`, syp: t.carried.balance.minor, carried: t.carried.carryingUsd.minor, value: t.valueUsd, gain: t.gainUsd }));
      return result(p.id, [
        { key: 'label', label: 'reports.col.name', kind: 'text' },
        { key: 'kind', label: 'reports.col.type', kind: 'text' },
        { key: 'syp', label: 'reports.col.syp_amount', kind: 'money', currency: 'SYP', total: true },
        { key: 'carried', label: 'reports.col.carried_usd', kind: 'money', currency: 'USD', total: true },
        { key: 'value', label: 'reports.col.value_usd', kind: 'money', currency: 'USD', total: true },
        { key: 'gain', label: 'reports.col.gain_usd', kind: 'money', currency: 'USD', total: true },
      ], rows, [`rate:${u.rateE4}`]);
    }
    case 'price_impact': {
      ctx.require('cost.view');
      const current = requireRate(ctx).rateE4;
      const newRate = p.viewRateE4 ?? current;
      const threshold = getShopSetting(ctx, 'currency.marginThresholdBps');
      const items = ctx.sqlite
        .prepare(
          `SELECT i.id AS id, i.code AS code, i.name_ar AS label, pr.price_e4 AS priceE4, pr.currency AS currency,
                  COALESCE(cs.last_unit_cost_e4, 0) AS costE4
             FROM prices pr JOIN items i ON i.id = pr.item_id JOIN item_units u ON u.id = pr.unit_id AND u.is_base = 1
             LEFT JOIN item_cost_state cs ON cs.item_id = i.id
            WHERE pr.deleted_at IS NULL AND i.deleted_at IS NULL AND pr.price_level_id = ? AND pr.currency = 'SYP'`,
        )
        .all(getShopSetting(ctx, 'sales.defaultPriceLevelId')) as { id: string; code: string; label: string; priceE4: number; currency: 'SYP'; costE4: number }[];
      const rows = items.map((it) => {
        const r = priceImpact({ price: { currency: 'SYP', e4: it.priceE4 }, costUsd: { currency: 'USD', e4: it.costE4 }, oldRate: current, newRate, thresholdBps: threshold });
        return { code: it.code, label: it.label, price: it.priceE4, cost: it.costE4, marginOld: r.marginOld.e4, marginNew: r.marginNew.e4, marginNewBps: r.marginNewBps, flagged: r.flagged ? '⚠' : '' };
      });
      return result(p.id, [
        { key: 'flagged', label: 'reports.col.flag', kind: 'text' },
        { key: 'code', label: 'reports.col.code', kind: 'text' },
        { key: 'label', label: 'reports.col.item', kind: 'text' },
        { key: 'price', label: 'reports.col.price_syp', kind: 'unit_amount', currency: 'SYP' },
        { key: 'cost', label: 'reports.col.cost_usd', kind: 'unit_amount', currency: 'USD' },
        { key: 'marginOld', label: 'reports.col.margin_before', kind: 'unit_amount', currency: 'USD' },
        { key: 'marginNew', label: 'reports.col.margin_after', kind: 'unit_amount', currency: 'USD' },
        { key: 'marginNewBps', label: 'reports.col.margin', kind: 'bps' },
      ], rows, [`rate:${current}->${newRate}`]);
    }
    case 'cost_changes': {
      // Items whose last purchase cost moved (T51): price them from the last cost.
      const rate = requireRate(ctx).rateE4;
      const rows = costChanges(ctx, from, to)
        .map((c) => {
          const last = c.last!;
          const priceUsd = c.basePrice ? convertUnit({ currency: c.basePrice.currency, e4: c.basePrice.priceE4 }, 'USD', rate) : null;
          return {
            code: c.code,
            label: c.nameAr,
            date: last.date,
            supplier: last.partyName ?? '',
            previous: c.previous!.costE4,
            last: last.costE4,
            changeBps: c.changeBps,
            average: c.avgCostE4,
            price: c.basePrice?.priceE4 ?? null,
            currency: c.basePrice?.currency ?? 'USD',
            marginBps: priceUsd ? unitMargin(priceUsd, { currency: 'USD', e4: last.costE4 }).marginBps : null,
          };
        })
        .sort((a, b) => b.date - a.date)
        .slice(0, p.limit);
      return result(p.id, [
        { key: 'code', label: 'reports.col.code', kind: 'text' },
        { key: 'label', label: 'reports.col.item', kind: 'text' },
        { key: 'date', label: 'reports.col.date', kind: 'datetime' },
        { key: 'supplier', label: 'reports.col.supplier', kind: 'text' },
        { key: 'previous', label: 'reports.col.previous_cost', kind: 'unit_amount', currency: 'USD' },
        { key: 'last', label: 'reports.col.last_cost', kind: 'unit_amount', currency: 'USD' },
        { key: 'changeBps', label: 'reports.col.change', kind: 'bps' },
        { key: 'average', label: 'reports.col.average_cost', kind: 'unit_amount', currency: 'USD' },
        { key: 'price', label: 'reports.col.price', kind: 'unit_amount', currency: { field: 'currency' } },
        { key: 'marginBps', label: 'reports.col.margin_last', kind: 'bps' },
      ], rows);
    }
    case 'rate_history': {
      const rows = ctx.sqlite
        .prepare(`SELECT r.effective_at AS date, r.rate_e4 AS rate, u.display_name AS who, r.note AS note FROM exchange_rates r LEFT JOIN users u ON u.id = r.set_by WHERE r.effective_at BETWEEN ? AND ? ORDER BY r.effective_at DESC LIMIT ?`)
        .all(from, to, p.limit) as Record<string, unknown>[];
      return result(p.id, [{ key: 'date', label: 'reports.col.date', kind: 'datetime' }, { key: 'rate', label: 'reports.col.rate', kind: 'rate' }, { key: 'who', label: 'reports.col.user', kind: 'text' }, { key: 'note', label: 'reports.col.memo', kind: 'text' }], rows);
    }
    case 'audit_log': {
      const rows = ctx.sqlite
        .prepare(`SELECT a.at AS date, a.action AS action, u.display_name AS who, ap.display_name AS approvedBy, a.entity AS entity, a.details AS details FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN users ap ON ap.id = a.approved_by WHERE a.at BETWEEN ? AND ? ORDER BY a.at DESC LIMIT ?`)
        .all(from, to, p.limit) as Record<string, unknown>[];
      return result(p.id, [{ key: 'date', label: 'reports.col.date', kind: 'datetime' }, { key: 'action', label: 'reports.col.action', kind: 'text' }, { key: 'who', label: 'reports.col.user', kind: 'text' }, { key: 'approvedBy', label: 'reports.col.approved_by', kind: 'text' }, { key: 'details', label: 'reports.col.details', kind: 'text' }], rows);
    }
    case 'documents': {
      const rows = ctx.sqlite
        .prepare(
          `SELECT d.id AS id, d.doc_date AS date, d.number AS number, d.type AS type, d.party_id AS partyId, pa.name_ar AS party, d.currency AS currency, d.total AS total, d.total_usd AS totalUsd, u.display_name AS who
             FROM documents d LEFT JOIN parties pa ON pa.id = d.party_id LEFT JOIN users u ON u.id = d.user_id
            WHERE d.doc_date BETWEEN ? AND ? ${p.documentType ? 'AND d.type = ?' : ''} ${p.partyId ? 'AND d.party_id = ?' : ''} ORDER BY d.doc_date DESC LIMIT ?`,
        )
        .all(from, to, ...(p.documentType ? [p.documentType] : []), ...(p.partyId ? [p.partyId] : []), p.limit) as Record<string, unknown>[];
      return result(p.id, [
        { key: 'date', label: 'reports.col.date', kind: 'datetime' },
        numberColumn('id'),
        { key: 'typeLabel', label: 'reports.col.type', kind: 'text' },
        { key: 'party', label: 'reports.col.party', kind: 'text', partyIdField: 'partyId' },
        { key: 'total', label: 'reports.col.total', kind: 'money', currency: { field: 'currency' } },
        { key: 'totalUsd', label: 'reports.col.usd', kind: 'money', currency: 'USD', total: true },
        { key: 'who', label: 'reports.col.user', kind: 'text' },
      ], rows.map((r) => ({ ...r, typeLabel: `documents.types.${String(r.type)}` })));
    }
  }
}

/** Ageing of USD receivables / payables: the balance is matched to the newest charges first (FIFO payments). */
function ageing(ctx: AppContext, p: ReportParams): ReportResult {
  const role = p.id === 'receivables_ageing' ? 'receivable' : 'payable';
  const sign: 1 | -1 = role === 'receivable' ? 1 : -1;
  const asOf = p.to ?? ctx.now();
  const lines = ctx.sqlite
    .prepare(
      `SELECT jl.party_id AS partyId, pa.name_ar AS name, jl.currency AS currency, jl.amount AS amount, jl.entry_date AS date
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id JOIN parties pa ON pa.id = jl.party_id
        WHERE a.role = ? AND jl.entry_date <= ? ORDER BY jl.entry_date`,
    )
    .all(role, asOf) as { partyId: string; name: string; currency: 'USD' | 'SYP'; amount: number; date: number }[];
  const groups = new Map<string, typeof lines>();
  for (const l of lines) {
    const k = `${l.partyId}|${l.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const rows: Record<string, unknown>[] = [];
  for (const [, ls] of groups) {
    // Shared with the owner dashboard (packages/core/src/debts/ageing.ts).
    const aged = ageBalance(ls, sign, asOf);
    if (aged) rows.push({ partyId: ls[0]!.partyId, label: ls[0]!.name, currency: ls[0]!.currency, ...aged });
  }
  const money = (key: string, label: string): Column => ({ key, label, kind: 'money', currency: { field: 'currency' }, total: true });
  return result(p.id, [{ key: 'label', label: 'reports.col.party', kind: 'text', partyIdField: 'partyId' }, { key: 'currency', label: 'reports.col.currency', kind: 'text' }, money('balance', 'reports.col.balance'), money('b0', 'reports.col.age_0_30'), money('b30', 'reports.col.age_31_60'), money('b60', 'reports.col.age_61_90'), money('b90', 'reports.col.age_90_plus')], rows);
}
