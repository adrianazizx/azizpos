/** The read-back of one posted document, shared by the main process (builds it) and the renderer (shows it). */
type Currency = 'USD' | 'SYP';
export interface Money {
  readonly currency: Currency;
  readonly minor: number;
}

export interface DocumentRef {
  readonly id: string;
  readonly type: string;
  readonly number: string | null;
  readonly date: number;
  readonly currency: Currency;
  readonly total: number;
}

/**
 * What a stock-in line cost in dollars (DECISIONS T68): purchases, purchase returns and opening stock,
 * only for users with `cost.view`. A purchase line is its net at the invoice's own rate, after its
 * share of the invoice discount; a return line is the average cost it took out of stock.
 */
export interface DocumentLineCost {
  /** USD cents for the whole line. */
  readonly usd: number;
  /** USD e4 per unit of the line (the unit it was entered in). */
  readonly unitE4: number;
}

export interface DocumentItemLine {
  readonly id: string;
  readonly itemId: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly unitNameAr: string;
  readonly qtyE3: number;
  /** In the document's currency, e4 of the major unit. */
  readonly unitPriceE4: number;
  readonly lineDiscount: number;
  readonly net: number;
  readonly tax: number;
  readonly batchNo: string | null;
  readonly expiryDate: number | null;
  readonly serials: string[];
  /** For invoices: how much of this line later documents returned (same units as qtyE3). */
  readonly returnedQtyE3: number;
  /** Stock-in documents, with `cost.view` only; otherwise null. */
  readonly cost: DocumentLineCost | null;
}

export interface DocumentAccountLine {
  readonly id: string;
  readonly accountNameAr: string | null;
  readonly accountNameEn: string | null;
  readonly partyName: string | null;
  readonly currency: Currency | null;
  readonly amount: number;
  readonly memo: string | null;
}

export interface DocumentPaymentRow {
  readonly kind: 'tender' | 'change';
  readonly cashBoxNameAr: string;
  readonly cashBoxNameEn: string;
  /** Positive = money in, negative = money out. */
  readonly money: Money;
}

export interface DocumentDetail {
  readonly id: string;
  readonly type: string;
  readonly number: string | null;
  readonly date: number;
  readonly currency: Currency;
  readonly rateE4: number;
  readonly userName: string;
  readonly party: {
    readonly id: string;
    readonly code: string;
    readonly nameAr: string;
    readonly nameEn: string | null;
    readonly phone: string | null;
  } | null;
  readonly itemLines: DocumentItemLine[];
  readonly accountLines: DocumentAccountLine[];
  readonly gross: number;
  readonly discounts: number;
  readonly tax: number;
  readonly total: number;
  readonly totalUsd: number;
  /** The total in the other currency at the document's rate (cash-rounded when it is SYP). */
  readonly otherTotal: Money;
  readonly payments: DocumentPaymentRow[];
  /** Amount left on the party's account by this document (sign as stored). */
  readonly debt: Money | null;
  readonly notes: string | null;
  /** A purchase: the number on the supplier's own invoice, as typed when it was entered. */
  readonly supplierInvoiceNo: string | null;
  /** For a return: the invoice it returns. For the reversal of a voucher: the voucher it undoes. */
  readonly original: DocumentRef | null;
  /** For an invoice: the returns posted against it. For a voucher: the one that reversed it. */
  readonly returns: DocumentRef[];
  /** A voucher that can still be undone with an opposite one (DECISIONS T84). */
  readonly reversible: boolean;
}

/** Vouchers a mistake can be undone on. Sales and purchases have returns instead. */
export const REVERSIBLE_TYPES = ['receipt_voucher', 'payment_voucher', 'expense_voucher', 'cash_transfer', 'currency_exchange', 'journal_voucher', 'opening_balances'] as const;
export const isReversible = (type: string): boolean => (REVERSIBLE_TYPES as readonly string[]).includes(type);

/**
 * How a document was settled when it was posted: all in cash ('paid'), part cash and part on the
 * party's account ('partial'), or all on the account ('credit'). For a return, "paid" is cash handed
 * back and "credit" is taken off the account. Vouchers: 'none'. Receipts posted later reduce the
 * party's balance, never one invoice, so a status never changes.
 */
export type DocumentPayStatus = 'paid' | 'partial' | 'credit' | 'none';

/** One row of an invoice list (the Invoices screen, a customer's page). */
export interface DocumentListRow {
  readonly id: string;
  readonly type: string;
  readonly number: string | null;
  readonly date: number;
  readonly currency: Currency;
  readonly total: number;
  readonly totalUsd: number;
  /**
   * Cash that settled the document, net of change, in the document currency: received for a sales
   * invoice, handed back for a sales return, paid out for a purchase invoice. Not negative in normal use.
   */
  readonly paid: number;
  readonly paidUsd: number;
  /** Left on the party's account by an invoice, or taken off it by a return (amounts not signed). */
  readonly debt: Money | null;
  readonly debtUsd: number;
  readonly party: {
    readonly id: string;
    readonly code: string;
    readonly nameAr: string;
    readonly nameEn: string | null;
    readonly phone: string | null;
  } | null;
  readonly userName: string;
  /** Item lines on the document. */
  readonly itemCount: number;
  /** For an invoice: returns posted against it. */
  readonly returnsCount: number;
  /** For a return: the number of the invoice it returns. */
  readonly originalNumber: string | null;
  readonly status: DocumentPayStatus;
}

export interface DocumentListTotals {
  readonly count: number;
  /** Invoices minus returns, USD. */
  readonly salesUsd: number;
  /** Cash in at the till net of change and refunds, USD. */
  readonly paidUsd: number;
  /** Left on account by invoices minus taken off by returns, USD. */
  readonly debtUsd: number;
}

export interface DocumentListResult {
  readonly rows: DocumentListRow[];
  /** More documents matched than were returned. */
  readonly truncated: boolean;
  /** Over every matching document, not only the rows returned. */
  readonly totals: DocumentListTotals;
}

/** One row of the recent vouchers list: who or what it was for, and what was written on it. */
export interface RecentVoucher extends DocumentListRow {
  readonly about: string;
  readonly notes: string | null;
}
