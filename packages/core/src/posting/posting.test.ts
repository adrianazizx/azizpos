import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  buildEntry,
  computeInvoice,
  convert,
  DEFAULT_CASH_ROUNDING,
  isBalanced,
  line,
  maxRoundingFine,
  postSale,
  settle,
  toFine,
  usdImbalance,
  type CashRoundingConfig,
  type Currency,
  type JournalLine,
} from '../index';

const R = 1_150_000;
const usd = (minor: number) => ({ currency: 'USD' as const, minor });
const syp = (minor: number) => ({ currency: 'SYP' as const, minor });
const boxes = { USD: 'box-usd', SYP: 'box-syp' };

const byRole = (lines: JournalLine[], role: string) => lines.filter((l) => l.role === role);

describe('journal helpers', () => {
  it('line() signs debits and credits and honours a USD override', () => {
    const dr = line({ role: 'cash', amount: syp(60_000), side: 'dr' }, R);
    expect(dr).toMatchObject({ amount: 60_000, usd: 522, currency: 'SYP' });
    const cr = line({ role: 'sales', amount: usd(0), side: 'cr' }, R);
    expect(cr).toMatchObject({ amount: 0, usd: 0 });
    const ov = line({ role: 'receivable', amount: syp(100), side: 'cr', usd: usd(7), memo: 'm', partyId: 'p', accountId: 'a', cashBoxId: 'b' }, R);
    expect(ov).toMatchObject({ amount: -100, usd: -7, memo: 'm', partyId: 'p', accountId: 'a', cashBoxId: 'b' });
  });
  it('buildEntry drops empty lines and books the residue', () => {
    const lines = buildEntry(
      [
        { role: 'cash', amount: syp(60_000), side: 'dr' }, // 5.22
        { role: 'cash', amount: usd(0), side: 'dr' },
        { role: 'sales', amount: usd(522), side: 'cr' },
      ],
      R,
    );
    expect(lines).toHaveLength(2);
    expect(isBalanced(lines)).toBe(true);
    const unbalanced = buildEntry([{ role: 'cash', amount: syp(100), side: 'dr' }], R, 'exchange_differences');
    expect(unbalanced.at(-1)).toMatchObject({ role: 'exchange_differences', usd: -1, amount: -1, currency: 'USD' });
    expect(usdImbalance(unbalanced)).toBe(0);
  });
});

describe('postSale', () => {
  it('E2 as a journal entry: cash in both currencies, change, sales', () => {
    const totals = computeInvoice({ currency: 'SYP', lines: [{ qtyE3: 1000, unitPrice: { currency: 'SYP', e4: 11_500_000 } }], cashRounding: DEFAULT_CASH_ROUNDING });
    const settlement = settle({ total: totals.total, rate: R, tenders: [usd(500), syp(60_000)], changeCurrency: 'SYP', cashRounding: { ...DEFAULT_CASH_ROUNDING, SYP: { stepMinor: 100, direction: 'nearest' } } });
    const lines = postSale({ kind: 'sale', totals, settlement, cashBoxes: boxes, lineCosts: [usd(800)] });
    expect(isBalanced(lines)).toBe(true);
    expect(byRole(lines, 'cash').map((l) => [l.currency, l.amount, l.usd])).toEqual([
      ['USD', 500, 500],
      ['SYP', 60_000, 522],
      ['SYP', -2_500, -22],
    ]);
    expect(byRole(lines, 'sales')[0]).toMatchObject({ amount: -115_000, usd: -1_000 });
    expect(byRole(lines, 'cogs')[0]).toMatchObject({ amount: 800 });
    expect(byRole(lines, 'inventory')[0]).toMatchObject({ amount: -800 });
    expect(byRole(lines, 'rounding_differences')).toHaveLength(0);
  });

  it('credit sale with discount, tax and invoice rounding; then the matching return', () => {
    const totals = computeInvoice({
      currency: 'SYP',
      lines: [{ qtyE3: 1000, unitPrice: { currency: 'SYP', e4: 11_534_500 }, taxBps: 500, discount: { kind: 'amount', minor: 100 } }],
      cashRounding: DEFAULT_CASH_ROUNDING,
    });
    const settlement = settle({ total: totals.total, rate: R, tenders: [], changeCurrency: 'SYP', cashRounding: DEFAULT_CASH_ROUNDING, creditCurrency: 'USD' });
    const sale = postSale({ kind: 'sale', totals, settlement, partyId: 'cust-1', cashBoxes: boxes, lineCosts: [] });
    expect(isBalanced(sale)).toBe(true);
    expect(byRole(sale, 'receivable')[0]).toMatchObject({ partyId: 'cust-1', currency: 'USD', amount: 1_000 });
    expect(byRole(sale, 'tax_payable')).toHaveLength(1);
    expect(byRole(sale, 'discount_given')[0]!.amount).toBe(100);
    expect(byRole(sale, 'cogs')).toHaveLength(0);

    const ret = postSale({ kind: 'return', totals, settlement, partyId: 'cust-1', cashBoxes: boxes, lineCosts: [usd(500)] });
    expect(isBalanced(ret)).toBe(true);
    expect(byRole(ret, 'sales_returns')[0]!.amount).toBeGreaterThan(0);
    expect(byRole(ret, 'receivable')[0]!.amount).toBe(-1_000);
    expect(byRole(ret, 'inventory')[0]!.amount).toBe(500);
  });

  it('change in USD goes to the USD box; a credit sale without a party still posts', () => {
    const totals = computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1000, unitPrice: { currency: 'USD', e4: 75_000 } }], cashRounding: DEFAULT_CASH_ROUNDING });
    const s = settle({ total: totals.total, rate: R, tenders: [usd(1_000)], changeCurrency: 'USD', cashRounding: DEFAULT_CASH_ROUNDING });
    const lines = postSale({ kind: 'sale', totals, settlement: s, cashBoxes: boxes, lineCosts: [] });
    expect(lines.find((l) => l.amount === -250)?.cashBoxId).toBe('box-usd');
    const c = settle({ total: totals.total, rate: R, tenders: [], changeCurrency: 'USD', cashRounding: DEFAULT_CASH_ROUNDING, creditCurrency: 'USD' });
    expect(byRole(postSale({ kind: 'sale', totals, settlement: c, cashBoxes: boxes, lineCosts: [] }), 'receivable')[0]!.partyId).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Property tests (spec §15)                                           */
/* ------------------------------------------------------------------ */

const currencyArb = fc.constantFrom<Currency>('USD', 'SYP');
const rateArb = fc.integer({ min: 50_0000, max: 50_000_0000 }); // 50 .. 50,000 SYP per USD
const stepArb = fc.constantFrom(1, 5, 10, 100, 500, 1000, 2500, 5000);
const directionArb = fc.constantFrom('nearest' as const, 'customer' as const, 'shop' as const);
const cashArb: fc.Arbitrary<CashRoundingConfig> = fc.record({
  USD: fc.record({ stepMinor: fc.constantFrom(1, 5, 25, 100), direction: directionArb }),
  SYP: fc.record({ stepMinor: stepArb, direction: directionArb }),
});
const lineArb = (c: Currency) =>
  fc.record({
    qtyE3: fc.integer({ min: 1, max: 50_000 }),
    unitPrice: fc.record({ currency: fc.constant(c), e4: fc.integer({ min: 0, max: c === 'USD' ? 5_000_000 : 500_000_000 }) }),
    taxBps: fc.constantFrom(0, 0, 0, 500, 1100),
    discount: fc.option(fc.record({ kind: fc.constant('percent' as const), bps: fc.integer({ min: 0, max: 5000 }) }), { nil: null }),
  });

const scenarioArb = currencyArb.chain((c) =>
  fc.record({
    currency: fc.constant(c),
    rate: rateArb,
    cash: cashArb,
    lines: fc.array(lineArb(c), { minLength: 1, maxLength: 12 }),
    invoiceDiscountBps: fc.integer({ min: 0, max: 2000 }),
    usdPartMinor: fc.integer({ min: 0, max: 2_000_000 }),
    changeCurrency: currencyArb,
    credit: fc.boolean(),
    overpayExtra: fc.integer({ min: 0, max: 1_000_000 }),
    kind: fc.constantFrom('sale' as const, 'return' as const),
    costs: fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 12, maxLength: 12 }),
  }),
);

describe('properties', () => {
  it('any generated invoice and payment produce a balanced journal with a bounded residue', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const totals = computeInvoice({
          currency: sc.currency,
          lines: sc.lines,
          discount: { kind: 'percent', bps: sc.invoiceDiscountBps },
          cashRounding: sc.cash,
        });
        // Pay part in USD and the rest (plus some extra) in SYP, or leave it on credit.
        const totalFine = toFine(totals.total, sc.rate);
        const usdTender = usd(Math.min(sc.usdPartMinor, Number(totalFine / BigInt(sc.rate))));
        const remainingFine = totalFine - toFine(usdTender, sc.rate);
        const sypMinor = remainingFine <= 0n ? 0 : Number((remainingFine + 9_999n) / 10_000n) + sc.overpayExtra;
        const tenders = sc.credit ? [usdTender] : [usdTender, syp(sypMinor)];
        const s = settle({
          total: totals.total,
          rate: sc.rate,
          tenders,
          changeCurrency: sc.changeCurrency,
          cashRounding: sc.cash,
          creditCurrency: sc.credit ? 'USD' : null,
          flow: sc.kind === 'sale' ? 'in' : 'out',
        });
        expect(s.settled).toBe(true);

        // Tender and change never differ from the total by more than one rounding step.
        const diffFine = toFine(s.rounding, sc.rate);
        const bound = maxRoundingFine(sc.rate, sc.cash);
        expect(diffFine <= bound && diffFine >= -bound).toBe(true);

        const lines = postSale({
          kind: sc.kind,
          totals,
          settlement: s,
          cashBoxes: boxes,
          lineCosts: sc.lines.map((_, i) => usd(sc.costs[i] ?? 0)),
        });
        expect(isBalanced(lines)).toBe(true);
        // The rounding line stays small: cash rounding + at most one cent per converted line.
        const residue = lines.filter((l) => l.role === 'rounding_differences').reduce((a, l) => a + Math.abs(l.usd), 0);
        const boundUsdCents = Number(bound / BigInt(sc.rate)) + lines.length + 2;
        expect(residue).toBeLessThanOrEqual(boundUsdCents * 2);
      }),
      { numRuns: 2000 },
    );
  });

  it('USD -> SYP -> USD is exact at any realistic rate (SYP minor is finer than a cent)', () => {
    fc.assert(
      fc.property(rateArb, fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }), (rate, minor) => {
        const back = convert(convert(usd(minor), 'SYP', rate), 'USD', rate);
        expect(back).toEqual(usd(minor));
      }),
    );
  });
});
