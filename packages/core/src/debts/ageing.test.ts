import { describe, expect, it } from 'vitest';
import { ageBalance, overdueOf } from './ageing';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 17);
const daysAgo = (n: number) => now - n * DAY;

describe('ageBalance', () => {
  it('payments settle the oldest debt first; the rest is aged by its charge date', () => {
    // 100 owed 100 days ago, 50 owed 40 days ago, 30 owed 5 days ago, 120 paid 10 days ago.
    const a = ageBalance(
      [
        { amount: 100, date: daysAgo(100) },
        { amount: 50, date: daysAgo(40) },
        { amount: -120, date: daysAgo(10) },
        { amount: 30, date: daysAgo(5) },
      ],
      1,
      now,
    );
    expect(a).toEqual({ balance: 60, b0: 30, b30: 30, b60: 0, b90: 0 });
    expect(overdueOf(a!)).toBe(0);
  });

  it('every bucket edge, and an unexplained remainder counts as oldest', () => {
    const a = ageBalance(
      [
        { amount: 10, date: daysAgo(30) },
        { amount: 20, date: daysAgo(60) },
        { amount: 40, date: daysAgo(90) },
        { amount: 80, date: daysAgo(91) },
      ].sort((x, y) => x.date - y.date),
      1,
      now,
    );
    expect(a).toEqual({ balance: 150, b0: 10, b30: 20, b60: 40, b90: 80 });
    expect(overdueOf(a!)).toBe(120);
    // A balance larger than the charges in view (an opening balance): the excess is oldest.
    expect(ageBalance([{ amount: 5, date: daysAgo(2) }], 1, now)).toEqual({ balance: 5, b0: 5, b30: 0, b60: 0, b90: 0 });
  });

  it('suppliers: credits are what the shop owes; nothing owed gives null', () => {
    expect(ageBalance([{ amount: -70, date: daysAgo(70) }, { amount: 20, date: daysAgo(3) }], -1, now)).toEqual({ balance: 50, b0: 0, b30: 0, b60: 50, b90: 0 });
    expect(ageBalance([{ amount: 20, date: daysAgo(3) }, { amount: -20, date: daysAgo(1) }], 1, now)).toBeNull();
    expect(ageBalance([{ amount: -5, date: daysAgo(1) }], 1, now)).toBeNull();
  });
});
