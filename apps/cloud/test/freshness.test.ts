/** How old the dashboard says its numbers are, and what a customer is told about a price (DECISIONS T87). */
import { describe, expect, it } from 'vitest';
import { freshnessOf, priceTrust, PRICE_DOUBT_MS, PRICE_HIDE_MS, QUIET_MS, RETIRED_MS } from '../lib/freshness';
import { ago, countOf, t } from '../lib/i18n';

const NOW = 1_800_000_000_000;
const till = (name: string, ageMs: number | null, revoked = false) => ({ name, code: name, at: ageMs === null ? null : NOW - ageMs, revoked });

describe('freshness', () => {
  it('no till, a till that syncs, a shop that went quiet', () => {
    expect(freshnessOf([], NOW)).toEqual({ state: 'none', at: null, quiet: [] });
    expect(freshnessOf([till('T1', 60_000)], NOW)).toEqual({ state: 'live', at: NOW - 60_000, quiet: [] });
    expect(freshnessOf([till('T1', QUIET_MS)], NOW).state).toBe('live');
    expect(freshnessOf([till('T1', QUIET_MS + 1), till('T2', 3_600_000)], NOW)).toMatchObject({ state: 'old', at: NOW - QUIET_MS - 1 });
  });
  it('names the one that is quiet while another is up to date, until it is clearly put away', () => {
    expect(freshnessOf([till('T1', 0), till('T2', 7_200_000)], NOW)).toEqual({ state: 'live', at: NOW, quiet: [{ name: 'T2', at: NOW - 7_200_000 }] });
    expect(freshnessOf([till('T1', 0), till('T2', RETIRED_MS + 1)], NOW).quiet).toEqual([]);
    expect(freshnessOf([till('T1', 0), till('T2', null)], NOW).quiet).toEqual([{ name: 'T2', at: null }]);
  });
  it('a disconnected till is not waited for, but what it sent still dates the numbers', () => {
    expect(freshnessOf([till('T1', 0), till('T2', 7_200_000, true)], NOW).quiet).toEqual([]);
    expect(freshnessOf([till('T1', 60_000, true)], NOW)).toEqual({ state: 'old', at: NOW - 60_000, quiet: [] });
  });
  it('a price is sure, then doubtful, then only the cashier knows', () => {
    const at = (age: number) => priceTrust({ state: 'old', at: NOW - age }, NOW);
    expect([at(0), at(PRICE_DOUBT_MS), at(PRICE_DOUBT_MS + 1), at(PRICE_HIDE_MS), at(PRICE_HIDE_MS + 1)]).toEqual(['sure', 'sure', 'doubt', 'doubt', 'ask']);
    expect(priceTrust({ state: 'none', at: null }, NOW)).toBe('sure');
  });
});

describe('numbers with their nouns', () => {
  it('Arabic counts one, two, a few and many differently', () => {
    expect([1, 2, 3, 10, 11, 99, 100, 103, 111].map((n) => countOf(n, 'minute', 'ar'))).toEqual(['دقيقة', 'دقيقتين', '3 دقائق', '10 دقائق', '11 دقيقة', '99 دقيقة', '100 دقيقة', '103 دقائق', '111 دقيقة']);
    expect(countOf(1, 'customer', 'ar')).toBe('زبون واحد');
    expect([1, 2, 0].map((n) => countOf(n, 'invoice', 'en'))).toEqual(['1 invoice', '2 invoices', '0 invoices']);
  });
  it('says how long ago in a sentence', () => {
    const ar = t('ar');
    expect([0, 60_000, 120_000, 5 * 60_000, 3_600_000, 26 * 3_600_000, 72 * 3_600_000].map((m) => ago(NOW - m, ar, NOW, 'ar'))).toEqual(['الآن', 'منذ دقيقة', 'منذ دقيقتين', 'منذ 5 دقائق', 'منذ ساعة', 'منذ 26 ساعة', 'منذ 3 أيام']);
    expect(ago(NOW - 120_000, t('en'), NOW, 'en')).toBe('2 minutes ago');
    expect(ago(null, ar, NOW, 'ar')).toBe('أبداً');
  });
});
