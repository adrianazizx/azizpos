/**
 * What an item costs (DECISIONS T51). Read-only: the books keep weighted-average cost
 * (T6); this adds the LAST cost from supplier invoices next to it, the history of purchase
 * costs, and the margin booked on every sale, so the owner can price from the last cost.
 *
 *  - Last cost: the newest purchase invoice (or opening stock) for the item; its lines'
 *    USD cost (net, converted at the invoice's own rate) over their base quantity. Several
 *    lines of one invoice are combined, so a free bonus line lowers the cost.
 *  - Average cost: stock value / quantity, as the sales are costed.
 *  - Sale margin: the line's net in USD minus the cost booked when it was sold.
 */
import { inArray } from 'drizzle-orm';
import { itemUnits } from '@azizpos/db/sqlite';
import { averageUnitCost, big, costChangeBps, costPerBaseUnit, divRound, lineAfterDiscount, lineTotal, netUnitPrice, num, priceVsCost } from '@azizpos/core';
import type { AppContext } from './context';
import { AppError } from './errors';
import { requireRate } from './rates';
import { getShopSetting } from './settings';
import { LINE_USD, SIGN } from './sqlparts';
import { priceCheckSchema } from '../../shared/sales';
import type { CostPoint, CostSummary, ItemCostDetail, LinePriceCheck, PurchaseHistoryRow, SaleMarginRow } from '../../shared/costs';

export type { CostPoint, CostSummary, ItemCostDetail, LinePriceCheck, PurchaseHistoryRow, SaleMarginRow, SalesTotals } from '../../shared/costs';

/** Documents whose lines set an item's cost. */
const COST_SOURCES = `('purchase_invoice','opening_stock')`;
const CHUNK = 500;

interface SourceRow {
  itemId: string;
  documentId: string;
  number: string;
  type: CostPoint['type'];
  date: number;
  partyName: string | null;
  cost: number;
  qty: number;
  rn: number;
}

function chunks<T>(xs: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

const marks = (n: number) => Array.from({ length: n }, () => '?').join(',');

/**
 * The newest two cost documents of each item (rn 1 = last, 2 = previous); every item when
 * `itemIds` is null. One row per item and document.
 */
function latestSources(ctx: AppContext, itemIds: readonly string[] | null): SourceRow[] {
  const query = (ids: readonly string[] | null) =>
    ctx.sqlite
      .prepare(
        `WITH src AS (
           SELECT dl.item_id AS itemId, d.id AS documentId, d.number AS number, d.type AS type, d.doc_date AS date,
                  p.name_ar AS partyName, SUM(dl.cost_usd) AS cost, SUM(dl.base_qty_e3) AS qty
             FROM document_lines dl JOIN documents d ON d.id = dl.document_id
             LEFT JOIN parties p ON p.id = d.party_id
            WHERE d.type IN ${COST_SOURCES} AND dl.base_qty_e3 > 0 ${ids ? `AND dl.item_id IN (${marks(ids.length)})` : 'AND dl.item_id IS NOT NULL'}
            GROUP BY dl.item_id, d.id
         )
         SELECT * FROM (SELECT src.*, ROW_NUMBER() OVER (PARTITION BY itemId ORDER BY date DESC, documentId DESC) AS rn FROM src)
          WHERE rn <= 2`,
      )
      .all(...(ids ?? [])) as SourceRow[];
  return itemIds === null ? query(null) : chunks([...new Set(itemIds)]).flatMap(query);
}

function point(r: SourceRow | undefined): CostPoint | null {
  if (!r) return null;
  const cost = costPerBaseUnit(r.cost, r.qty);
  if (!cost) return null;
  return { costE4: cost.e4, date: r.date, documentId: r.documentId, number: r.number, type: r.type, partyName: r.partyName };
}

function stockStates(ctx: AppContext, itemIds: readonly string[]): Map<string, { qty: number; value: number; last: number }> {
  const out = new Map<string, { qty: number; value: number; last: number }>();
  for (const ids of chunks(itemIds)) {
    const sums = ctx.sqlite
      .prepare(`SELECT item_id AS itemId, SUM(qty_e3) AS qty, SUM(cost_usd) AS value FROM stock_movements WHERE item_id IN (${marks(ids.length)}) GROUP BY item_id`)
      .all(...ids) as { itemId: string; qty: number; value: number }[];
    const cached = ctx.sqlite
      .prepare(`SELECT item_id AS itemId, last_unit_cost_e4 AS last FROM item_cost_state WHERE item_id IN (${marks(ids.length)})`)
      .all(...ids) as { itemId: string; last: number }[];
    const lastBy = new Map(cached.map((c) => [c.itemId, c.last]));
    for (const id of ids) out.set(id, { qty: 0, value: 0, last: lastBy.get(id) ?? 0 });
    for (const s of sums) out.set(s.itemId, { qty: s.qty, value: s.value, last: lastBy.get(s.itemId) ?? 0 });
  }
  return out;
}

interface ItemInfo {
  id: string;
  code: string;
  nameAr: string;
  priceE4: number | null;
  currency: 'USD' | 'SYP' | null;
}

function itemInfo(ctx: AppContext, itemIds: readonly string[]): Map<string, ItemInfo> {
  const level = getShopSetting(ctx, 'sales.defaultPriceLevelId');
  const out = new Map<string, ItemInfo>();
  for (const ids of chunks(itemIds)) {
    const rows = ctx.sqlite
      .prepare(
        `SELECT i.id AS id, i.code AS code, i.name_ar AS nameAr, pr.price_e4 AS priceE4, pr.currency AS currency
           FROM items i
           LEFT JOIN item_units u ON u.item_id = i.id AND u.is_base = 1 AND u.deleted_at IS NULL
           LEFT JOIN prices pr ON pr.item_id = i.id AND pr.unit_id = u.id AND pr.price_level_id = ? AND pr.deleted_at IS NULL
          WHERE i.id IN (${marks(ids.length)})`,
      )
      .all(level, ...ids) as ItemInfo[];
    for (const r of rows) if (!out.has(r.id)) out.set(r.id, r);
  }
  return out;
}

function summarise(
  itemIds: readonly string[],
  sources: readonly SourceRow[],
  states: ReadonlyMap<string, { qty: number; value: number; last: number }>,
  info: ReadonlyMap<string, ItemInfo>,
): CostSummary[] {
  const byItem = new Map<string, SourceRow[]>();
  for (const r of sources) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  return itemIds.map((itemId) => {
    const rows = byItem.get(itemId) ?? [];
    const last = point(rows.find((r) => r.rn === 1));
    const previous = point(rows.find((r) => r.rn === 2));
    const s = states.get(itemId) ?? { qty: 0, value: 0, last: 0 };
    const it = info.get(itemId);
    return {
      itemId,
      code: it?.code ?? '',
      nameAr: it?.nameAr ?? '',
      basePrice: it && it.priceE4 !== null && it.currency ? { currency: it.currency, priceE4: it.priceE4 } : null,
      stockQtyE3: s.qty,
      valueUsd: s.value,
      avgCostE4: averageUnitCost({ qtyE3: s.qty, valueMinor: s.value, lastUnitCostE4: s.last }).e4,
      last,
      previous,
      changeBps: last && previous ? costChangeBps(previous.costE4, last.costE4) : null,
    };
  });
}

/** Last, previous and average cost of each item (in the order given). Needs `cost.view`. */
export function costSummaries(ctx: AppContext, itemIds: readonly string[]): CostSummary[] {
  ctx.require('cost.view');
  const ids = [...new Set(itemIds)];
  return summarise(ids, latestSources(ctx, ids), stockStates(ctx, ids), itemInfo(ctx, ids));
}

/**
 * Sale prices against the item's last and average cost (DECISIONS T62): the price window on the
 * sale screen and the cart's changed lines. The price counted is one unit after the line's own
 * discount, tax included, before any invoice discount. Anyone who sells learns whether a price is
 * below cost; the costs themselves are returned only with `cost.view`.
 */
export function checkLinePrices(ctx: AppContext, raw: unknown): LinePriceCheck[] {
  ctx.require('sale.create');
  const input = priceCheckSchema.parse(raw);
  if (input.lines.length === 0) return [];
  const rateE4 = requireRate(ctx).rateE4;
  const ids = [...new Set(input.lines.map((l) => l.itemId))];
  // No item names or prices needed here: an empty info map skips that query.
  const summaries = new Map(summarise(ids, latestSources(ctx, ids), stockStates(ctx, ids), new Map()).map((s) => [s.itemId, s]));
  const units = ctx.db.select().from(itemUnits).where(inArray(itemUnits.id, [...new Set(input.lines.map((l) => l.unitId))])).all();
  const seeCost = ctx.can('cost.view');
  return input.lines.map((l) => {
    const unit = units.find((u) => u.id === l.unitId && u.itemId === l.itemId);
    if (!unit) throw new AppError('errors.not_found');
    const line = { qtyE3: l.qtyE3, unitPrice: { currency: input.currency, e4: l.unitPriceE4 }, discount: l.discount ?? null };
    if (line.discount?.kind === 'amount' && line.discount.minor > lineTotal(line.qtyE3, line.unitPrice).minor) throw new AppError('errors.discount_exceeds_line');
    const net = netUnitPrice(line);
    const s = summaries.get(l.itemId);
    const cmp = priceVsCost({ price: net, rateE4, factorE3: unit.factorE3, lastBaseE4: s?.last?.costE4 ?? null, avgBaseE4: s?.avgCostE4 ?? null });
    return {
      netUnitE4: net.e4,
      lineNet: lineAfterDiscount(line).net,
      below: cmp.below,
      costs: seeCost
        ? {
            last: cmp.last && s?.last ? { ...cmp.last, date: s.last.date, number: s.last.number, type: s.last.type, partyName: s.last.partyName } : null,
            average: cmp.average ? { ...cmp.average, stockQtyE3: s?.stockQtyE3 ?? 0 } : null,
          }
        : null,
    };
  });
}

/** Items whose last cost differs from the previous one, last cost dated within [from, to]. */
export function costChanges(ctx: AppContext, from: number, to: number): CostSummary[] {
  ctx.require('cost.view');
  const sources = latestSources(ctx, null);
  const changed = [...new Set(sources.filter((r) => r.rn === 1 && r.date >= from && r.date <= to).map((r) => r.itemId))];
  return summarise(changed, sources, stockStates(ctx, changed), itemInfo(ctx, changed)).filter((s) => s.last && s.previous && s.last.costE4 !== s.previous.costE4);
}

/** Profit as a share of sales, bps (as in the Profit by item report). */
const marginOf = (salesUsd: number, costUsd: number): number | null => (salesUsd === 0 ? null : num(divRound(big(salesUsd - costUsd) * 10_000n, big(salesUsd))));

/** One item's cost picture: summary, purchase history and the margin of each sale. Needs `cost.view`. */
export function itemCostDetail(ctx: AppContext, itemId: string, limit = 200): ItemCostDetail {
  ctx.require('cost.view');
  const [summary] = costSummaries(ctx, [itemId]);

  const docs = ctx.sqlite
    .prepare(
      `SELECT d.id AS documentId, d.doc_date AS date, d.number AS number, d.type AS type, p.name_ar AS partyName,
              json_extract(d.data, '$.supplierInvoiceNo') AS supplierInvoiceNo, d.currency AS currency, d.rate_e4 AS rateE4,
              SUM(dl.base_qty_e3) AS qty, SUM(dl.cost_usd) AS totalUsd, COUNT(*) AS lines,
              MAX(u.name_ar) AS unitName, MAX(dl.qty_e3) AS enteredQty, MAX(dl.unit_price_e4) AS unitPriceE4
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id
         LEFT JOIN parties p ON p.id = d.party_id
         LEFT JOIN item_units u ON u.id = dl.unit_id
        WHERE d.type IN ${COST_SOURCES} AND dl.item_id = ? AND dl.base_qty_e3 > 0
        GROUP BY d.id ORDER BY d.doc_date DESC, d.id DESC LIMIT ?`,
    )
    .all(itemId, limit + 1) as {
    documentId: string;
    date: number;
    number: string;
    type: CostPoint['type'];
    partyName: string | null;
    supplierInvoiceNo: string | null;
    currency: 'USD' | 'SYP';
    rateE4: number;
    qty: number;
    totalUsd: number;
    lines: number;
    unitName: string | null;
    enteredQty: number;
    unitPriceE4: number;
  }[];
  const costs = docs.map((d) => costPerBaseUnit(d.totalUsd, d.qty)?.e4 ?? 0);
  const purchases: PurchaseHistoryRow[] = docs.slice(0, limit).map((d, i) => {
    const older = costs[i + 1];
    return {
      documentId: d.documentId,
      date: d.date,
      number: d.number,
      type: d.type,
      partyName: d.partyName,
      supplierInvoiceNo: d.supplierInvoiceNo === null ? null : String(d.supplierInvoiceNo),
      currency: d.currency,
      rateE4: d.rateE4,
      qtyE3: d.qty,
      // Opening stock lines carry no unit or price: only purchases show what was typed.
      entered: d.lines === 1 && d.type === 'purchase_invoice' ? { unitName: d.unitName, qtyE3: d.enteredQty, unitPriceE4: d.unitPriceE4 } : null,
      totalUsd: d.totalUsd,
      costE4: costs[i] ?? 0,
      changeBps: older === undefined ? null : costChangeBps(older, costs[i] ?? 0),
    };
  });

  const saleRows = ctx.sqlite
    .prepare(
      `SELECT d.id AS documentId, d.doc_date AS date, d.number AS number, d.type AS type, p.name_ar AS partyName,
              ${SIGN} * dl.base_qty_e3 AS qty, ${SIGN} * ${LINE_USD} AS sales, ${SIGN} * dl.cost_usd AS cost
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id
         LEFT JOIN parties p ON p.id = d.party_id
        WHERE d.type IN ('sales_invoice','sales_return') AND dl.item_id = ?
        ORDER BY d.doc_date DESC, d.id DESC, dl.line_no DESC LIMIT ?`,
    )
    .all(itemId, limit) as { documentId: string; date: number; number: string; type: SaleMarginRow['type']; partyName: string | null; qty: number; sales: number; cost: number }[];
  const sales: SaleMarginRow[] = saleRows.map((r) => ({
    documentId: r.documentId,
    date: r.date,
    number: r.number,
    type: r.type,
    partyName: r.partyName,
    qtyE3: r.qty,
    salesUsd: r.sales,
    costUsd: r.cost,
    profitUsd: r.sales - r.cost,
    unitPriceE4: costPerBaseUnit(r.sales, r.qty)?.e4 ?? 0,
    unitCostE4: costPerBaseUnit(r.cost, r.qty)?.e4 ?? 0,
    marginBps: marginOf(r.sales, r.cost),
  }));

  const t = ctx.sqlite
    .prepare(
      `SELECT COUNT(*) AS lines, COALESCE(SUM(${SIGN} * dl.base_qty_e3), 0) AS qty, COALESCE(SUM(${SIGN} * ${LINE_USD}), 0) AS sales, COALESCE(SUM(${SIGN} * dl.cost_usd), 0) AS cost
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id
        WHERE d.type IN ('sales_invoice','sales_return') AND dl.item_id = ?`,
    )
    .get(itemId) as { lines: number; qty: number; sales: number; cost: number };

  return {
    summary: summary!,
    purchases,
    sales,
    salesTotals: { lines: t.lines, qtyE3: t.qty, salesUsd: t.sales, costUsd: t.cost, profitUsd: t.sales - t.cost, marginBps: marginOf(t.sales, t.cost) },
  };
}
