import { describe, expect, it } from 'vitest';
import type { AppContext } from '../src/main/services/context';
import { newShop, type TestClock } from './helpers';
import { baseUnitOf, makeCustomer, makeItem } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { findInvoice, postReturnDocument, postSaleDocument } from '../src/main/services/sales';
import { postAdjustmentDocument } from '../src/main/services/inventory';
import { listAccounts } from '../src/main/services/accounts';
import { customerDebtUsd } from '../src/main/services/parties';
import { expenseAccounts, postExpenseVoucher, postJournalVoucher, postOpeningBalancesDocument, postSettlementVoucher, postYearEnd, reverseVoucher } from '../src/main/services/vouchers';
import { runReport } from '../src/main/services/reports';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

const DAY = 86_400_000;
type Tender = { currency: 'USD' | 'SYP'; minor: number };
const usd = (minor: number): Tender => ({ currency: 'USD', minor });

/** A shop with one item that costs $70 and sells for $100, a customer and an open shift. */
async function shop() {
  const { ctx, clock } = await newShop();
  const item = makeItem(ctx, { code: 'A', nameAr: 'مكواة', priceUsdE4: 1_000_000 });
  postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: item, deltaQtyE3: 1_000_000, costUsd: 7_000_000 }] });
  openShift(ctx, { counts: { USD: 1_000_000, SYP: 100_000_000 } });
  const cust = makeCustomer(ctx, 'C1');
  const unit = baseUnitOf(ctx, item);
  /** Sell `qty` pieces: what is not paid goes on the customer's account. */
  const sell = (qty: number, paid: Tender[], partyId: string | null = cust, priceE4?: number) =>
    postSaleDocument(ctx, { currency: 'USD', partyId, lines: [{ itemId: item, unitId: unit, qtyE3: qty * 1000, ...(priceE4 ? { priceOverrideE4: priceE4 } : {}) }] }, { tenders: paid, changeCurrency: 'USD', credit: partyId !== null });
  const voucher = (kind: 'receipt' | 'payment', tenders: Tender[], partyId = cust) => postSettlementVoucher(ctx, { kind, partyId, ledger: 'receivable', balanceCurrency: 'USD', tenders });
  const giveBack = (number: string, qty: number, refund: Tender[], toAccount = false) => {
    const inv = findInvoice(ctx, number);
    return postReturnDocument(ctx, { originalId: inv.document.id, lines: [{ originalLineId: inv.lines[0]!.id, qtyE3: qty * 1000 }], refund: { tenders: refund, changeCurrency: 'USD', toAccount } });
  };
  return { ctx, clock, cust, sell, voucher, giveBack };
}

const report = (ctx: AppContext, p: Record<string, unknown> = {}) => runReport(ctx, { id: 'profit_collected', ...p });
/** Cash and profit of the whole report, or of a period, in dollars. */
const sums = (ctx: AppContext, from?: number, to?: number) => {
  const t = report(ctx, { from, to }).totals!;
  return { cash: t.cash! / 100, earned: t.earned! / 100 };
};
const profitByItem = (ctx: AppContext) => runReport(ctx, { id: 'profit_by_item' }).totals!.profit!;
const role = (ctx: AppContext, r: string) => listAccounts(ctx).find((a) => a.role === r)!.id;

describe('Profit collected', () => {
  it('pays the cost back first, counts a debt on the day it is paid, and takes off the expenses', async () => {
    const { ctx, clock, sell, voucher } = await shop();
    sell(1, [usd(6_000)]);
    clock.advance(DAY);
    sell(1, [usd(10_000)], null);
    clock.advance(DAY);
    const day3 = clock.now();
    voucher('receipt', [usd(2_500)]);
    clock.advance(DAY);
    voucher('receipt', [usd(1_500)]);
    postExpenseVoucher(ctx, { lines: [{ accountId: expenseAccounts(ctx).find((a) => a.nameEn === 'Rent')!.id, amount: usd(1_000) }], tenders: [usd(1_000)] });

    const r = report(ctx);
    expect(r.rows.map(({ label: _label, ...v }) => v)).toEqual([
      { cash: 6_000, earned: 0, expenses: 0, net: 0, atSale: 6_000, debts: 0, salesProfit: 3_000 },
      { cash: 10_000, earned: 3_000, expenses: 0, net: 3_000, atSale: 10_000, debts: 0, salesProfit: 3_000 },
      { cash: 2_500, earned: 1_500, expenses: 0, net: 1_500, atSale: 0, debts: 2_500, salesProfit: 0 },
      { cash: 1_500, earned: 1_500, expenses: 1_000, net: 500, atSale: 0, debts: 1_500, salesProfit: 0 },
    ]);
    expect(r.totals).toEqual({ cash: 20_000, earned: 6_000, expenses: 1_000, net: 5_000, atSale: 16_000, debts: 4_000, salesProfit: 6_000 });
    // The same days as "Sales by day"; the last two days alone hold only the old debt.
    expect(r.rows.slice(0, 2).map((x) => x.label)).toEqual(runReport(ctx, { id: 'sales_by_day' }).rows.map((x) => x.label));
    expect(sums(ctx, day3)).toEqual({ cash: 40, earned: 30 });
    // Everything is paid, so it is the profit the other report shows.
    expect(r.totals!.earned).toBe(profitByItem(ctx));
  });

  it('settles the oldest invoice first, and counts a loss on the day of the sale', async () => {
    const { ctx, clock, sell, voucher } = await shop();
    sell(1, []);
    sell(1, [], undefined, 500_000); // $50 for goods that cost $70
    expect(sums(ctx)).toEqual({ cash: 0, earned: -20 });
    clock.advance(DAY);
    voucher('receipt', [usd(10_000)]);
    expect(sums(ctx)).toEqual({ cash: 100, earned: 10 });
    voucher('receipt', [usd(5_000)]);
    expect(sums(ctx)).toEqual({ cash: 150, earned: 10 });
    expect(profitByItem(ctx)).toBe(1_000);
  });

  it('returns: cash handed back, and off the account', async () => {
    const { ctx, clock, sell, voucher, giveBack } = await shop();
    // Two sold for $200, $160 paid: $20 above their cost.
    const a = sell(2, [usd(16_000)]);
    expect(sums(ctx)).toEqual({ cash: 160, earned: 20 });
    clock.advance(DAY);
    // One comes back for $100 cash: $60 is held for a piece that cost $70. No debt moved that day.
    giveBack(a.number, 1, [usd(10_000)]);
    expect(sums(ctx)).toEqual({ cash: 60, earned: 0 });
    expect(sums(ctx, clock.now())).toEqual({ cash: -100, earned: -20 });
    clock.advance(DAY);
    voucher('receipt', [usd(4_000)]);
    expect(sums(ctx)).toEqual({ cash: 100, earned: 30 });

    // Sold on credit and brought back in full off the account: as if it never happened.
    const b = sell(1, []);
    giveBack(b.number, 1, []);
    expect(sums(ctx)).toEqual({ cash: 100, earned: 30 });
    // Paid in cash, brought back to the account, then taken out in cash.
    const c = sell(1, [usd(10_000)]);
    giveBack(c.number, 1, [], true);
    expect(sums(ctx)).toEqual({ cash: 200, earned: 30 });
    voucher('payment', [usd(10_000)]);
    expect(sums(ctx)).toEqual({ cash: 100, earned: 30 });
    expect(profitByItem(ctx)).toBe(3_000);
  });

  it('a reversed receipt takes its cash and profit back; a debt written off is neither', async () => {
    const { ctx, clock, cust, sell, voucher } = await shop();
    sell(1, []);
    const v = voucher('receipt', [usd(9_000)]);
    expect(sums(ctx)).toEqual({ cash: 90, earned: 20 });
    clock.advance(DAY);
    reverseVoucher(ctx, { id: v.id, reason: 'خطأ' });
    expect(sums(ctx)).toEqual({ cash: 0, earned: 0 });
    expect(sums(ctx, clock.now())).toEqual({ cash: -90, earned: -20 });

    postJournalVoucher(ctx, { lines: [{ accountId: role(ctx, 'discount_given'), currency: 'USD', amount: 10_000 }, { accountId: role(ctx, 'receivable'), partyId: cust, currency: 'USD', amount: -10_000 }] });
    expect(customerDebtUsd(ctx, cust)).toBe(0);
    expect(sums(ctx)).toEqual({ cash: 0, earned: 0 });
  });

  it('money from an opening balance is cash without profit; money in advance earns when goods are sold', async () => {
    const { ctx, clock, cust, sell, voucher } = await shop();
    postOpeningBalancesDocument(ctx, { lines: [{ kind: 'receivable', partyId: cust, currency: 'USD', amount: 5_000 }] });
    sell(1, []);
    voucher('receipt', [usd(5_000)]);
    expect(sums(ctx)).toEqual({ cash: 50, earned: 0 });
    clock.advance(DAY);
    // $100 settles the invoice, $80 more stays as their credit.
    voucher('receipt', [usd(18_000)]);
    expect(sums(ctx)).toEqual({ cash: 230, earned: 30 });
    clock.advance(DAY);
    sell(1, []);
    expect(sums(ctx, clock.now())).toEqual({ cash: 0, earned: 10 });
  });

  it('change handed back is not cash received', async () => {
    const { ctx, sell, giveBack } = await shop();
    const a = sell(1, [usd(12_000)], null);
    expect(sums(ctx)).toEqual({ cash: 100, earned: 30 });
    // On a return the customer hands $20 back out of $120.
    giveBack(a.number, 1, [usd(12_000)]);
    expect(sums(ctx)).toEqual({ cash: 0, earned: 0 });
  });

  it('SYP cash counts at its own rate; the report can be shown in SYP at one rate', async () => {
    const { ctx, sell, voucher } = await shop();
    sell(1, [{ currency: 'SYP', minor: 690_000 }]); // 6,900.00 at 115 = $60
    voucher('receipt', [{ currency: 'SYP', minor: 287_500 }]); // 2,875.00 = $25
    expect(sums(ctx)).toEqual({ cash: 85, earned: 15 });
    const syp = report(ctx, { view: 'syp_at', viewRateE4: 1_200_000 });
    expect(syp.columns.filter((c) => c.kind === 'money').every((c) => c.currency === 'SYP')).toBe(true);
    expect(syp.totals).toMatchObject({ cash: 1_020_000, earned: 180_000 });
    expect(() => report(ctx, { view: 'syp_at' })).toThrow(/view_rate_required/);
    expect(report(ctx, { view: 'syp_doc' }).columns[1]!.currency).toBe('USD');
  });

  it('agrees with following every payment to its invoice, over months of random trade', async () => {
    const { ctx, clock, sell, voucher } = await shop();
    const custs = [makeCustomer(ctx, 'R1'), makeCustomer(ctx, 'R2'), makeCustomer(ctx, 'R3')];
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    // The slow way: each customer's invoices with what was paid on them, oldest settled first.
    const books = custs.map(() => [] as { price: number; cost: number; paid: number }[]);
    const earnedNow = () => books.flat().reduce((a, i) => a + (i.price < i.cost ? i.price - i.cost : Math.max(0, i.paid - i.cost)), 0);
    const checkpoints: { at: number; earned: number }[] = [];
    let cash = 0;
    for (let n = 0; n < 120; n++) {
      const c = rnd(custs.length);
      const owed = books[c]!.reduce((a, i) => a + i.price - i.paid, 0);
      if (owed > 0 && rnd(2)) {
        const pay = 1 + rnd(owed);
        voucher('receipt', [usd(pay)], custs[c]);
        cash += pay;
        let left = pay;
        for (const i of books[c]!) {
          const part = Math.min(left, i.price - i.paid);
          i.paid += part;
          left -= part;
        }
      } else {
        const qty = 1 + rnd(3);
        const price = qty * (6_000 + rnd(60) * 100);
        const paid = rnd(price);
        sell(qty, paid ? [usd(paid)] : [], custs[c], (price / qty) * 100);
        cash += paid;
        books[c]!.push({ price, cost: qty * 7_000, paid });
      }
      checkpoints.push({ at: clock.now(), earned: earnedNow() });
      clock.advance(DAY / 3 + rnd(DAY));
    }
    const all = report(ctx).totals!;
    expect(all).toMatchObject({ cash, earned: earnedNow() });
    // Any period is the difference between its two ends, so periods add up.
    for (const i of [10, 37, 60, 95, 118]) {
      const { at, earned } = checkpoints[i]!;
      expect(report(ctx, { to: at }).totals!.earned).toBe(earned);
      expect(report(ctx, { from: at + 1 }).totals!.earned).toBe(earnedNow() - earned);
    }
    // Once everyone has paid, it is the profit on all sales.
    custs.forEach((id, c) => {
      const owed = books[c]!.reduce((a, i) => a + i.price - i.paid, 0);
      if (owed) voucher('receipt', [usd(owed)], id);
    });
    expect(report(ctx).totals!.earned).toBe(profitByItem(ctx));
  });

  it('needs the cost and financial permissions', async () => {
    const { ctx } = await shop();
    await saveUser(ctx, { username: 'stock1', displayName: 'S', roleId: roleIdForKey('stock_keeper'), password: 'stock123' });
    await saveUser(ctx, { username: 'acc1', displayName: 'A', roleId: roleIdForKey('accountant'), password: 'account1' });
    logout(ctx);
    await login(ctx, { username: 'stock1', secret: 'stock123', kind: 'password' });
    expect(() => report(ctx)).toThrow(/permission/);
    logout(ctx);
    await login(ctx, { username: 'acc1', secret: 'account1', kind: 'password' });
    expect(() => report(ctx)).not.toThrow();
  });
});

describe('expenses after the year is closed', () => {
  it('stay in the Expenses report and in Profit collected', async () => {
    const { ctx, clock }: { ctx: AppContext; clock: TestClock } = await shop();
    postExpenseVoucher(ctx, { lines: [{ accountId: expenseAccounts(ctx).find((a) => a.nameEn === 'Rent')!.id, amount: usd(1_000) }], tenders: [usd(1_000)] });
    clock.advance(1_000);
    postYearEnd(ctx, { yearEndDate: clock.now() });
    expect(runReport(ctx, { id: 'expenses' }).totals!.amount).toBe(1_000);
    expect(report(ctx).totals!.expenses).toBe(1_000);
  });
});
