/** Cost data shown to users with `cost.view` (DECISIONS T51). Amounts: USD cents; unit costs and prices: USD e4 per base unit. */

export interface CostPoint {
  /** USD e4 per base unit. */
  readonly costE4: number;
  readonly date: number;
  readonly documentId: string;
  readonly number: string;
  readonly type: 'purchase_invoice' | 'opening_stock';
  readonly partyName: string | null;
}

export interface CostSummary {
  readonly itemId: string;
  readonly code: string;
  readonly nameAr: string;
  /** The base unit's price at the shop's default (retail) level. */
  readonly basePrice: { readonly currency: 'USD' | 'SYP'; readonly priceE4: number } | null;
  readonly stockQtyE3: number;
  /** Stock value in USD cents (the Inventory account's share of this item). */
  readonly valueUsd: number;
  /** Weighted-average cost per base unit, USD e4; the last average when nothing is on hand. */
  readonly avgCostE4: number;
  readonly last: CostPoint | null;
  readonly previous: CostPoint | null;
  /** Last vs previous cost, bps of the previous one. */
  readonly changeBps: number | null;
}

export interface PurchaseHistoryRow {
  readonly documentId: string;
  readonly date: number;
  readonly number: string;
  readonly type: CostPoint['type'];
  readonly partyName: string | null;
  readonly supplierInvoiceNo: string | null;
  readonly currency: 'USD' | 'SYP';
  readonly rateE4: number;
  /** Base quantity received on this document. */
  readonly qtyE3: number;
  /** As entered, when the item is on one line: its unit, quantity and price in the document currency. */
  readonly entered: { readonly unitName: string | null; readonly qtyE3: number; readonly unitPriceE4: number } | null;
  readonly totalUsd: number;
  readonly costE4: number;
  /** Against the next older row. */
  readonly changeBps: number | null;
}

export interface SaleMarginRow {
  readonly documentId: string;
  readonly date: number;
  readonly number: string;
  readonly type: 'sales_invoice' | 'sales_return';
  readonly partyName: string | null;
  /** Signed base quantity (returns negative). */
  readonly qtyE3: number;
  /** Signed USD cents. */
  readonly salesUsd: number;
  readonly costUsd: number;
  readonly profitUsd: number;
  /** Per base unit, USD e4. */
  readonly unitPriceE4: number;
  readonly unitCostE4: number;
  readonly marginBps: number | null;
}

export interface SalesTotals {
  readonly lines: number;
  readonly qtyE3: number;
  readonly salesUsd: number;
  readonly costUsd: number;
  readonly profitUsd: number;
  readonly marginBps: number | null;
}

export interface ItemCostDetail {
  readonly summary: CostSummary;
  readonly purchases: PurchaseHistoryRow[];
  readonly sales: SaleMarginRow[];
  /** All sales of the item, not only the rows listed. */
  readonly salesTotals: SalesTotals;
}

/**
 * A sale price against the item's last and average cost (DECISIONS T62). `below` is given to
 * everyone who sells; `costs` only with `cost.view` (cashiers learn THAT a price is below cost,
 * never the cost). Costs, profits: USD e4 per selling unit (base cost x unit factor).
 */
export interface LinePriceCheck {
  /** One unit after the line discount, document currency e4. */
  readonly netUnitE4: number;
  /** The line after its own discount (before any invoice discount). */
  readonly lineNet: { readonly currency: 'USD' | 'SYP'; readonly minor: number };
  readonly below: 'last' | 'average' | 'both' | null;
  readonly costs: {
    readonly last: { readonly unitCostE4: number; readonly profitE4: number; readonly marginBps: number | null; readonly markupBps: number | null; readonly date: number; readonly number: string; readonly type: CostPoint['type']; readonly partyName: string | null } | null;
    readonly average: { readonly unitCostE4: number; readonly profitE4: number; readonly marginBps: number | null; readonly markupBps: number | null; readonly stockQtyE3: number } | null;
  } | null;
}
