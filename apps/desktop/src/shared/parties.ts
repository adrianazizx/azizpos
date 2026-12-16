/** A customer's (or supplier's) page, built by the main process and shown by the renderer. */
import type { DocumentListRow } from './documents';

type Currency = 'USD' | 'SYP';

export interface PartyBalanceRow {
  readonly currency: Currency;
  readonly ledger: 'receivable' | 'payable';
  /** Debit positive: a positive receivable = they owe us; a negative payable = we owe them. */
  readonly amount: number;
  readonly usd: number;
}

export interface PartyDetails {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly kind: 'customer' | 'supplier' | 'both';
  readonly phone: string | null;
  readonly address: string | null;
  readonly notes: string | null;
  readonly creditLimitUsd: number | null;
  readonly defaultPriceLevelId: string | null;
  readonly defaultCurrency: Currency | null;
  readonly active: boolean;
  readonly balances: PartyBalanceRow[];
}

/** Sales to the party (customers) or purchases from it (suppliers), all in USD. */
export interface PartyTrade {
  readonly invoices: number;
  readonly returns: number;
  /** Invoices minus returns. */
  readonly netUsd: number;
  /** Cash that changed hands on the invoices and returns themselves (positive = the money moved our way for sales, their way for purchases). */
  readonly tillUsd: number;
  /** Cash through receipt (customers) or payment (suppliers) vouchers. */
  readonly vouchersUsd: number;
  readonly lastDate: number | null;
}

export interface PartyItemRow {
  readonly itemId: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly unitNameAr: string;
  /** Net of returns, in base units (e3). */
  readonly qtyE3: number;
  /** Invoices the item was on. */
  readonly invoices: number;
  /** Net of returns, USD at each document's rate. */
  readonly usd: number;
  readonly lastDate: number;
}

export interface PartyOverview {
  readonly party: PartyDetails;
  readonly firstDate: number | null;
  readonly lastDate: number | null;
  readonly sales: PartyTrade;
  readonly purchases: PartyTrade;
  /** Invoices and returns (sales and purchases), newest first. */
  readonly documents: DocumentListRow[];
  /** Receipt and payment vouchers, newest first. */
  readonly vouchers: DocumentListRow[];
  /** What the party bought from us (sales), most spent first. */
  readonly itemsSold: PartyItemRow[];
  /** What we bought from the party (purchases), most spent first. */
  readonly itemsBought: PartyItemRow[];
}
