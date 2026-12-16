import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import fs from 'node:fs';
import path from 'node:path';
import { findCustomersByPhone, listParties, nextPartyCode, quickAddCustomer, saveParty } from '../src/main/services/parties';
import { runImport } from '../src/main/services/importer';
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

describe('one customer per phone number', () => {
  it('finds a customer by the same number written another way', async () => {
    const { ctx } = await newShop();
    const a = quickAddCustomer(ctx, { nameAr: 'أبو محمد', phone: '0944 555 666' });
    quickAddCustomer(ctx, { nameAr: 'جار', phone: '0944 555 667' });
    for (const typed of ['0944555666', '+963 944 555 666', '00963-944-555-666', '٠٩٤٤٥٥٥٦٦٦']) expect(findCustomersByPhone(ctx, typed).map((p) => p.id), typed).toEqual([a.id]);
    expect(findCustomersByPhone(ctx, '0944')).toEqual([]);
    expect(findCustomersByPhone(ctx, '0944 555 666', a.id)).toEqual([]);
    expect(findCustomersByPhone(ctx, '0944555666')[0]?.balances).toEqual([]);
  });

  it('refuses a second customer with a number that is taken, at the till and on the Customers screen', async () => {
    const { ctx } = await newShop();
    const a = quickAddCustomer(ctx, { nameAr: 'أبو محمد', phone: '0944 555 666' });
    expect(() => quickAddCustomer(ctx, { nameAr: 'آخر', phone: '+963944555666' })).toThrow(/party_phone_taken/);
    expect(() => saveParty(ctx, { nameAr: 'آخر', kind: 'both', phone: '944-555-666' })).toThrow(/party_phone_taken/);
    const b = quickAddCustomer(ctx, { nameAr: 'ثاني', phone: '0933 111 222' });
    expect(() => saveParty(ctx, { id: b.id, code: b.code, nameAr: 'ثاني', kind: 'customer', phone: '0944555666' })).toThrow(/party_phone_taken/);
    // Short numbers are not compared; a customer's own number is not a clash with itself.
    quickAddCustomer(ctx, { nameAr: 'قصير', phone: '123' });
    quickAddCustomer(ctx, { nameAr: 'قصير ٢', phone: '123' });
    expect(saveParty(ctx, { id: a.id, code: a.code, nameAr: 'أبو محمد الحلبي', kind: 'customer', phone: '+963 944 555 666' })).toBe(a.id);
    // Inactive customers keep their number.
    saveParty(ctx, { id: b.id, code: b.code, nameAr: 'ثاني', kind: 'customer', phone: '0933 111 222', active: false });
    expect(() => quickAddCustomer(ctx, { nameAr: 'جديد', phone: '0933111222' })).toThrow(/party_phone_taken/);
  });

  it('suppliers are not checked, and the importer keeps shared numbers from old lists', async () => {
    const { ctx, dir } = await newShop();
    saveParty(ctx, { nameAr: 'مورد', kind: 'supplier', phone: '011 444 5566' });
    saveParty(ctx, { nameAr: 'مورد ٢', kind: 'supplier', phone: '011 444 5566' });
    expect(quickAddCustomer(ctx, { nameAr: 'زبون', phone: '011 444 5566' }).kind).toBe('customer');
    const file = path.join(dir, 'customers.csv');
    fs.writeFileSync(file, 'code,name,phone\nF1,الأب,0955 000 111\nF2,الابن,0955000111\n');
    await runImport(ctx, file, { target: 'customers', sheet: 'customers.csv', mapping: { code: 0, nameAr: 1, phone: 2 } });
    expect(findCustomersByPhone(ctx, '0955000111').map((p) => p.code).sort()).toEqual(['F1', 'F2']);
    // An imported duplicate can still be edited as long as its number stays the same.
    const f2 = findCustomersByPhone(ctx, '0955000111').find((p) => p.code === 'F2')!;
    expect(saveParty(ctx, { id: f2.id, code: 'F2', nameAr: 'الابن الأصغر', kind: 'customer', phone: '0955 000 111' })).toBe(f2.id);
  });
});
