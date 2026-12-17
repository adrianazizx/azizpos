import { describe, expect, it } from 'vitest';
import { allowedNav, AREAS, can, cleanAreas, NAV, USERNAME_RE } from '../lib/perms';

describe('dashboard permissions (T76)', () => {
  const owner = { role: 'owner' as const, areas: [] };
  const stockOnly = { role: 'manager' as const, areas: ['stock' as const] };
  const none = { role: 'manager' as const, areas: [] };

  it('the owner may do everything; a manager only the ticked areas, never admin', () => {
    for (const p of [...AREAS, 'admin' as const]) expect(can(owner, p)).toBe(true);
    expect(can(stockOnly, 'stock')).toBe(true);
    for (const p of ['sales', 'costs', 'debts', 'admin'] as const) expect(can(stockOnly, p)).toBe(false);
    expect(can({ role: 'manager', areas: [...AREAS] }, 'admin')).toBe(false);
  });

  it('menus: the owner sees all pages; a stock manager sees Today, Scan, Stock and Rate', () => {
    expect(allowedNav(owner).map((n) => n.href)).toEqual(NAV.map((n) => n.href));
    expect(allowedNav(stockOnly).map((n) => n.href)).toEqual(['/', '/scan', '/stock', '/rates']);
    expect(allowedNav(none).map((n) => n.href)).toEqual(['/', '/rates']);
    // At most four bottom tabs plus "More" on a phone.
    expect(NAV.filter((n) => n.tab).length).toBeLessThanOrEqual(4);
  });

  it('stored areas are cleaned: unknown keys dropped, fixed order, non-arrays empty', () => {
    expect(cleanAreas(['debts', 'admin', 'stock', 'x'])).toEqual(['stock', 'debts']);
    expect(cleanAreas(null)).toEqual([]);
    expect(cleanAreas('stock')).toEqual([]);
  });

  it('usernames: 3-30 of a-z 0-9 _ . only', () => {
    for (const ok of ['azizadmin', 'store.mgr', 'a_1', 'x'.repeat(30)]) expect(USERNAME_RE.test(ok), ok).toBe(true);
    for (const bad of ['ab', 'Aziz', 'has space', 'عزيز', 'a-b', 'x'.repeat(31), '']) expect(USERNAME_RE.test(bad), bad).toBe(false);
  });
});
