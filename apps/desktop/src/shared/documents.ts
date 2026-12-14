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

export interface DocumentItemLine {
  readonly id: string;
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
  /** For a return: the invoice it returns. */
  readonly original: DocumentRef | null;
  /** For an invoice: the returns posted against it. */
  readonly returns: DocumentRef[];
}
