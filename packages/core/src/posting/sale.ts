import { type Money } from '../money/money';
import { type InvoiceTotals } from '../money/invoice';
import { type SettlementResult } from '../money/settlement';
import { buildEntry, type JournalLine, type LineSpec } from './journal';

export interface SalePostingInput {
  readonly kind: 'sale' | 'return';
  readonly totals: InvoiceTotals;
  readonly settlement: SettlementResult;
  readonly partyId?: string | null;
  /** Cash box per tender currency (and for change). */
  readonly cashBoxes: { readonly USD: string; readonly SYP: string };
  /** Cost of goods for each line in USD cents (same order as totals.lines). */
  readonly lineCosts: readonly Money[];
}

/**
 * Journal entry for a sales invoice or a sales return.
 *
 * Sale:   Dr Cash (tenders)   Cr Cash (change)   Dr Receivable (debt)
 *         Dr Discount given   Cr Sales (gross excl. tax)   Cr Tax payable
 *         Dr/Cr Rounding (invoice cash rounding, settlement rounding, conversion residue)
 *         Dr COGS   Cr Inventory
 * Return: the mirror image, with Sales Returns instead of Sales.
 *
 * Balanced in USD by construction; the residue is bounded by tests.
 */
export function postSale(input: SalePostingInput): JournalLine[] {
  const { totals, settlement, partyId } = input;
  const rate = settlement.rate;
  const isSale = input.kind === 'sale';
  const inSide = isSale ? 'dr' : 'cr'; // money coming to the shop on a sale
  const outSide = isSale ? 'cr' : 'dr';
  const c = totals.currency;
  const m = (minor: number): Money => ({ currency: c, minor });

  const specs: LineSpec[] = [];

  for (const t of settlement.tenders) {
    specs.push({ role: 'cash', cashBoxId: input.cashBoxes[t.money.currency], amount: t.money, side: inSide });
  }
  if (settlement.change) {
    specs.push({
      role: 'cash',
      cashBoxId: input.cashBoxes[settlement.change.money.currency],
      amount: settlement.change.money,
      side: outSide,
    });
  }
  if (settlement.debt) {
    specs.push({ role: 'receivable', partyId: partyId ?? null, amount: settlement.debt.money, side: inSide });
  }

  const salesExTax = totals.gross.minor - totals.tax.minor;
  specs.push({ role: isSale ? 'sales' : 'sales_returns', amount: m(salesExTax), side: outSide });
  if (totals.tax.minor !== 0) specs.push({ role: 'tax_payable', amount: totals.tax, side: outSide });
  const discounts = totals.lineDiscounts.minor + totals.invoiceDiscount.minor;
  if (discounts !== 0) specs.push({ role: 'discount_given', amount: m(discounts), side: inSide });
  if (totals.roundingAdjustment.minor !== 0) {
    // Positive adjustment = customer pays more than the net = a gain on a sale.
    specs.push({ role: 'rounding_differences', amount: totals.roundingAdjustment, side: outSide });
  }

  const cost = input.lineCosts.reduce((a, l) => a + l.minor, 0);
  if (cost !== 0) {
    const costMoney: Money = { currency: 'USD', minor: cost };
    specs.push({ role: 'cogs', amount: costMoney, side: inSide });
    specs.push({ role: 'inventory', amount: costMoney, side: outSide });
  }

  return buildEntry(specs, rate);
}
