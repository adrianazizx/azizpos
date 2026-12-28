import { describe, expect, it } from 'vitest';
import { profitWaiting, type CreditInvoice } from './collected';

/** Sold for `net`, cost `cost`, `onAccount` left unpaid at the sale. */
const inv = (date: number, net: number, cost: number, onAccount: number, returns: CreditInvoice['returns'] = []): CreditInvoice => ({ date, netUsd: net, costUsd: cost, onAccountUsd: onAccount, returns });

describe('profitWaiting: the cost of an invoice is paid back first', () => {
  it('cost 70, price 100: nothing is earned until 70 is paid, then every dollar is profit', () => {
    const sale = [inv(1, 100, 70, 100)];
    const earned = (paid: number) => 30 - profitWaiting(sale, 100 - paid, 9);
    expect([0, 60, 70, 71, 85, 100].map(earned)).toEqual([0, 0, 0, 1, 15, 30]);
  });

  it('payments settle the oldest invoice first', () => {
    const two = [inv(1, 100, 70, 100), inv(2, 50, 20, 50)];
    expect(profitWaiting(two, 150, 9)).toBe(60);
    // 100 paid: the first invoice is settled, the second still owes all of it.
    expect(profitWaiting(two, 50, 9)).toBe(30);
    // 130 paid: 30 of the second, 20 of cost is back and 10 is earned.
    expect(profitWaiting(two, 20, 9)).toBe(20);
    expect(profitWaiting(two, 0, 9)).toBe(0);
  });

  it('counts only what had happened at the date asked about', () => {
    const list = [inv(1, 100, 70, 100, [{ date: 5, netUsd: 50, costUsd: 35, onAccountUsd: 50 }]), inv(3, 50, 20, 50)];
    expect(profitWaiting(list, 100, 2)).toBe(30);
    expect(profitWaiting(list, 150, 4)).toBe(60);
    expect(profitWaiting(list, 100, 5)).toBe(45);
  });

  it('a return takes its profit out of what is waiting', () => {
    // 60 paid, 40 owed; half comes back for 50 in cash: 10 is held against a cost of 35.
    const cash = [inv(1, 100, 70, 40, [{ date: 2, netUsd: 50, costUsd: 35, onAccountUsd: 0 }])];
    expect(profitWaiting(cash, 40, 9)).toBe(15);
    // All of it comes back, 40 of it off the account: nothing is left to wait for.
    const all = [inv(1, 100, 70, 40, [{ date: 2, netUsd: 100, costUsd: 70, onAccountUsd: 40 }])];
    expect(profitWaiting(all, 0, 9)).toBe(0);
  });

  it('a sale at a loss, an opening balance and a customer in credit have nothing waiting', () => {
    expect(profitWaiting([inv(1, 60, 70, 60)], 60, 9)).toBe(0);
    expect(profitWaiting([], 500, 9)).toBe(0);
    // 500 brought forward and an invoice on top: only the invoice's profit waits.
    expect(profitWaiting([inv(1, 100, 70, 100)], 600, 9)).toBe(30);
    expect(profitWaiting([inv(1, 100, 70, 100)], -20, 9)).toBe(0);
  });
});
