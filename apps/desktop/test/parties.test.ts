import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { listParties, nextPartyCode, quickAddCustomer, saveParty } from '../src/main/services/parties';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

describe('adding customers at the till', () => {
  it('generates per-device codes and keeps a code typed by hand', async () => {
    const { ctx } = await newShop({ deviceCode: 'T2' });
    expect(nextPartyCode(ctx)).toBe('T2-0001');
    const a = quickAddCustomer(ctx, { nameAr: 'أبو محمد', phone: '0944 123 456' });
    expect(a.code).toBe('T2-0001');
    expect(a.kind).toBe('customer');
    saveParty(ctx, { code: 'T2-0009', nameAr: 'يدوي', kind: 'customer' });
    saveParty(ctx, { code: '', nameAr: 'بدون رمز', kind: 'supplier' });
    expect(listParties(ctx, { query: 'بدون رمز' })[0]?.code).toBe('T2-0010');
    expect(() => saveParty(ctx, { code: 'T2-0001', nameAr: 'مكرر', kind: 'customer' })).toThrow(/party_code_taken/);
  });

  it('finds a customer by phone typed without spaces or with Arabic digits', async () => {
    const { ctx } = await newShop();
    const a = quickAddCustomer(ctx, { nameAr: 'أم خالد', phone: '0944 123 456' });
    expect(listParties(ctx, { query: '0944123456' }).map((p) => p.id)).toEqual([a.id]);
    expect(listParties(ctx, { query: '٠٩٤٤١٢٣' }).map((p) => p.id)).toEqual([a.id]);
  });

  it('a cashier can add a customer but not set a credit limit or edit customers', async () => {
    const { ctx } = await newShop();
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    await saveUser(ctx, { username: 'stock1', displayName: 'S', roleId: roleIdForKey('stock_keeper'), password: 'stock123' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    const c = quickAddCustomer(ctx, { nameAr: 'زبون جديد', phone: null, creditLimitUsd: 50_000 });
    expect(c.creditLimitUsd).toBeNull();
    expect(() => saveParty(ctx, { id: c.id, code: c.code, nameAr: 'تعديل', kind: 'customer' })).toThrow(/permission/);
    logout(ctx);
    await login(ctx, { username: 'stock1', secret: 'stock123', kind: 'password' });
    expect(() => quickAddCustomer(ctx, { nameAr: 'آخر' })).toThrow(/permission/);
  });

  it('an owner can set the credit limit when adding', async () => {
    const { ctx } = await newShop();
    expect(quickAddCustomer(ctx, { nameAr: 'مطعم', creditLimitUsd: 50_000 }).creditLimitUsd).toBe(50_000);
  });
});
