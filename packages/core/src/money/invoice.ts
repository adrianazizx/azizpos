import { big, divRound, num } from './round';
import { BPS, lineTotal, type Currency, type Money, type UnitAmount } from './money';
import { allocate } from './allocate';
import { cashRound, type CashRoundingConfig } from './pricing';

export type Discount =
  | { readonly kind: 'percent'; readonly bps: number }
  | { readonly kind: 'amount'; readonly minor: number };

export interface InvoiceLineInput {
  /** Quantity in thousandths of the base unit. Positive. */
  readonly qtyE3: number;
  /** Unit price in the DOCUMENT currency (see sellingUnitPrice). */
  readonly unitPrice: UnitAmount;
  readonly discount?: Discount | null;
  /** Tax rate in basis points; prices are tax-inclusive. Default 0. */
  readonly taxBps?: number;
}

export interface InvoiceInput {
  readonly currency: Currency;
  readonly lines: readonly InvoiceLineInput[];
  readonly discount?: Discount | null;
  /**
   * Cash rounding of the grand total. Applied to SYP documents only: a USD
   * document is rounded when (and if) it is paid in SYP, during settlement.
   */
  readonly cashRounding: CashRoundingConfig;
}

export interface InvoiceLineTotals {
  /** qty x unit price. */
  readonly gross: Money;
  readonly lineDiscount: Money;
  /** Share of the invoice-level discount allocated to this line. */
  readonly invoiceDiscountShare: Money;
  /** gross - lineDiscount - invoiceDiscountShare. */
  readonly net: Money;
  /** Tax included in `net`. */
  readonly tax: Money;
}

export interface InvoiceTotals {
  readonly currency: Currency;
  readonly lines: readonly InvoiceLineTotals[];
  readonly gross: Money;
  readonly lineDiscounts: Money;
  readonly invoiceDiscount: Money;
  /** Sum of line nets (gross - all discounts). */
  readonly net: Money;
  readonly tax: Money;
  /** Cash rounding added to the net to reach the total (SYP documents). */
  readonly roundingAdjustment: Money;
  /** What the customer owes. */
  readonly total: Money;
}

function discountAmount(base: bigint, d: Discount | null | undefined): bigint {
  if (!d) return 0n;
  if (d.kind === 'percent') {
    const bps = big(d.bps);
    if (bps < 0n || bps > BPS) throw new RangeError('Discount percent must be between 0 and 100%');
    return divRound(base * bps, BPS);
  }
  const amt = big(d.minor);
  if (amt < 0n) throw new RangeError('Discount amount must not be negative');
  if (amt > base) throw new RangeError('Discount exceeds the amount it applies to');
  return amt;
}

/** One line before the invoice discount: qty x price, the line's own discount, and what is left (the price's currency). */
export function lineAfterDiscount(line: InvoiceLineInput): { gross: Money; lineDiscount: Money; net: Money } {
  if (line.qtyE3 <= 0) throw new RangeError('Line quantity must be positive');
  const c = line.unitPrice.currency;
  const gross = big(lineTotal(line.qtyE3, line.unitPrice).minor);
  const lineDiscount = discountAmount(gross, line.discount);
  return { gross: { currency: c, minor: num(gross) }, lineDiscount: { currency: c, minor: num(lineDiscount) }, net: { currency: c, minor: num(gross - lineDiscount) } };
}

/** Compute all invoice totals. Pure and deterministic; the same input always gives the same totals. */
export function computeInvoice(input: InvoiceInput): InvoiceTotals {
  const c = input.currency;
  const m = (minor: bigint): Money => ({ currency: c, minor: num(minor) });

  const pre = input.lines.map((line) => {
    if (line.unitPrice.currency !== c) throw new TypeError('Line price must be in the document currency');
    const l = lineAfterDiscount(line);
    return { gross: big(l.gross.minor), lineDiscount: big(l.lineDiscount.minor), afterLine: big(l.net.minor), taxBps: big(line.taxBps ?? 0) };
  });

  const subtotal = pre.reduce((a, l) => a + l.afterLine, 0n);
  const invoiceDiscount = discountAmount(subtotal, input.discount);
  const shares = allocate(
    num(invoiceDiscount),
    pre.map((l) => num(l.afterLine)),
  );

  const lines: InvoiceLineTotals[] = pre.map((l, i) => {
    const share = big(shares[i] as number);
    const net = l.afterLine - share;
    if (l.taxBps < 0n) throw new RangeError('Tax rate must not be negative');
    const tax = l.taxBps === 0n ? 0n : divRound(net * l.taxBps, BPS + l.taxBps);
    return { gross: m(l.gross), lineDiscount: m(l.lineDiscount), invoiceDiscountShare: m(share), net: m(net), tax: m(tax) };
  });

  const sumOf = (pick: (l: InvoiceLineTotals) => Money) => lines.reduce((a, l) => a + big(pick(l).minor), 0n);
  const net = subtotal - invoiceDiscount;
  const total = c === 'SYP' ? big(cashRound(m(net), input.cashRounding, 'in').minor) : net;

  return {
    currency: c,
    lines,
    gross: m(sumOf((l) => l.gross)),
    lineDiscounts: m(sumOf((l) => l.lineDiscount)),
    invoiceDiscount: m(invoiceDiscount),
    net: m(net),
    tax: m(sumOf((l) => l.tax)),
    roundingAdjustment: m(total - net),
    total: m(total),
  };
}
