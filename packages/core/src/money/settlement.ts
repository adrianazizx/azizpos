import { absBig, big, num } from './round';
import { type Currency, type Money } from './money';
import { cashRoundingMode, type CashRoundingConfig, type Flow } from './pricing';
import { assertRate, fromFine, fromFineToStep, toFine, usdEquivalent, type Rate } from './rate';

/** A money line with its USD equivalent at the document's rate. */
export interface ValuedMoney {
  readonly money: Money;
  readonly usd: Money;
}

export interface SettlementInput {
  /** Amount owed, in the document currency. Positive. */
  readonly total: Money;
  readonly rate: Rate;
  /**
   * Cash handed over in either currency, each positive.
   * flow 'in': what the customer hands to the shop. flow 'out': what the shop hands out.
   */
  readonly tenders: readonly Money[];
  /** Currency in which any change is given back. */
  readonly changeCurrency: Currency;
  readonly cashRounding: CashRoundingConfig;
  /** 'in' for sales and receipts (default); 'out' for refunds and payments. */
  readonly flow?: Flow;
  /**
   * If set, an unpaid balance becomes a debt in this currency instead of blocking.
   * The owner decided all customer debts are kept in USD.
   */
  readonly creditCurrency?: Currency | null;
}

export interface SettlementResult {
  readonly rate: Rate;
  readonly total: ValuedMoney;
  readonly tenders: readonly ValuedMoney[];
  /** Change handed back, or null when there is none (after rounding). */
  readonly change: ValuedMoney | null;
  /** Unpaid balance turned into a debt (credit sale), or null. */
  readonly debt: ValuedMoney | null;
  /** Still owed, rounded for display in each currency. Zero when settled. */
  readonly due: { readonly USD: Money; readonly SYP: Money };
  /** True when nothing is left to pay (possibly after cash rounding, or as a debt). */
  readonly settled: boolean;
  /**
   * Rounding difference in the document currency: what was actually exchanged
   * (tenders - change + debt) minus the total. Positive = shop received more.
   */
  readonly rounding: Money;
  /**
   * USD residue that balances the USD equivalents:
   * sum(tenders.usd) - change.usd + debt.usd - total.usd.
   * Posted to the Rounding Differences account.
   */
  readonly roundingUsd: Money;
}

function nonNegative(m: Money, what: string): void {
  if (m.minor < 0) throw new RangeError(`${what} must not be negative`);
}

/**
 * Work out change, remaining balance, debt and rounding for one payment.
 *
 * All arithmetic is done in exact "fine" units (see rate.ts); rounding happens
 * once per output amount, using the cash-rounding rules for the currency.
 *
 * Worked example E2 (rate 115, SYP cash step 1.00):
 *   total 1,150.00 SYP; tenders $5.00 (= 575.00 SYP) and 600.00 SYP
 *   -> change 25.00 SYP; USD equivalents +5.00, +5.22, -0.22; net 10.00.
 */
export function settle(input: SettlementInput): SettlementResult {
  const { total, rate, tenders, changeCurrency, cashRounding } = input;
  const flow: Flow = input.flow ?? 'in';
  assertRate(rate);
  nonNegative(total, 'Total');
  tenders.forEach((t) => nonNegative(t, 'Tender'));

  const totalFine = toFine(total, rate);
  const paidFine = tenders.reduce((acc, t) => acc + toFine(t, rate), 0n);
  const balanceFine = totalFine - paidFine; // > 0: still owed; < 0: overpaid

  const sypRule = cashRounding.SYP;
  const usdRule = cashRounding.USD;
  const dueRounded = (currency: Currency): Money => {
    if (balanceFine <= 0n) return { currency, minor: 0 };
    const rule = currency === 'SYP' ? sypRule : usdRule;
    return fromFineToStep(balanceFine, currency, rate, rule.stepMinor, cashRoundingMode(rule.direction, flow));
  };
  const dueSyp = dueRounded('SYP');
  const dueUsd = dueRounded('USD');

  // Settled when the remaining balance rounds to zero in SYP cash.
  let settled = dueSyp.minor <= 0;

  let change: ValuedMoney | null = null;
  if (balanceFine < 0n) {
    const rule = changeCurrency === 'SYP' ? sypRule : usdRule;
    const reverse: Flow = flow === 'in' ? 'out' : 'in';
    const changeMoney = fromFineToStep(
      -balanceFine,
      changeCurrency,
      rate,
      rule.stepMinor,
      cashRoundingMode(rule.direction, reverse),
    );
    if (changeMoney.minor !== 0) change = { money: changeMoney, usd: usdEquivalent(changeMoney, rate) };
  }

  let debt: ValuedMoney | null = null;
  if (!settled && input.creditCurrency) {
    const debtMoney = fromFine(balanceFine, input.creditCurrency, rate);
    debt = { money: debtMoney, usd: usdEquivalent(debtMoney, rate) };
    settled = true;
  }

  const changeFine = change ? toFine(change.money, rate) : 0n;
  const debtFine = debt ? toFine(debt.money, rate) : 0n;
  const roundingFine = paidFine - changeFine + debtFine - totalFine;
  const rounding = fromFine(roundingFine, total.currency, rate);

  const totalValued: ValuedMoney = { money: total, usd: usdEquivalent(total, rate) };
  const tenderValued = tenders.map((t) => ({ money: t, usd: usdEquivalent(t, rate) }));
  const usdSum =
    tenderValued.reduce((acc, t) => acc + big(t.usd.minor), 0n) -
    big(change?.usd.minor ?? 0) +
    big(debt?.usd.minor ?? 0) -
    big(totalValued.usd.minor);

  return {
    rate,
    total: totalValued,
    tenders: tenderValued,
    change,
    debt,
    due: settled ? { USD: { currency: 'USD', minor: 0 }, SYP: { currency: 'SYP', minor: 0 } } : { USD: dueUsd, SYP: dueSyp },
    settled,
    rounding,
    roundingUsd: { currency: 'USD', minor: num(usdSum) },
  };
}

/**
 * The largest rounding difference (in fine units) a settlement may produce:
 * one full cash step of the larger of the two cash rules, plus one minor unit
 * of conversion rounding. Used by property tests and as a runtime guard.
 */
export function maxRoundingFine(rate: Rate, cashRounding: CashRoundingConfig): bigint {
  const sypStep = toFine({ currency: 'SYP', minor: cashRounding.SYP.stepMinor }, rate);
  const usdStep = toFine({ currency: 'USD', minor: cashRounding.USD.stepMinor }, rate);
  const usdMinor = toFine({ currency: 'USD', minor: 1 }, rate);
  return (sypStep > usdStep ? sypStep : usdStep) + usdMinor;
}

export function roundingFineOf(result: SettlementResult): bigint {
  return absBig(toFine(result.rounding, result.rate));
}
