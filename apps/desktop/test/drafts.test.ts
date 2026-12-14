/**
 * The open cart and the purchase being typed in are kept per user (DECISIONS T53): they survive
 * leaving the screen, logging out and a restart, and posting or parking removes them in the
 * same transaction.
 */
import { describe, expect, it } from 'vitest';
import { OWNER, newShop, openTestApp } from './helpers';
import { baseUnitOf, makeItem, makeSupplier } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { currentCart, parkCart, postSaleDocument, saveCurrentCart } from '../src/main/services/sales';
import { currentPurchase, postPurchaseDocument, saveCurrentPurchase } from '../src/main/services/inventory';
import { setRate } from '../src/main/services/rates';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

describe('the open cart', () => {
  it('is kept per user, across a logout and a restart, and re-priced at a new rate', async () => {
    const { ctx, clock, dir } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    const cart = { currency: 'USD' as const, partyId: null, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 2000 }] };

    expect(currentCart(ctx)).toBeNull();
    saveCurrentCart(ctx, cart);
    expect(currentCart(ctx)).toMatchObject({ cart: { lines: [{ itemId: soap, qtyE3: 2000 }] }, rateChanged: false });

    // Another user has their own (empty) cart.
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    expect(currentCart(ctx)).toBeNull();
    logout(ctx);

    // Restart: the owner's cart is still there; the rate changed meanwhile.
    ctx.sqlite.close();
    const again = openTestApp(dir, clock);
    await login(again, { username: OWNER.username, secret: OWNER.password, kind: 'password' });
    clock.advance(60_000);
    setRate(again, { rateE4: 1_250_000 });
    const back = currentCart(again);
    expect(back?.cart.lines).toHaveLength(1);
    expect(back).toMatchObject({ savedRateE4: 1_150_000, currentRateE4: 1_250_000, rateChanged: true });

    // Saving an empty cart removes it.
    saveCurrentCart(again, { ...cart, lines: [] });
    expect(currentCart(again)).toBeNull();
  });

  it('posting removes it, a failed post keeps it, parking moves it to the parked list', async () => {
    const { ctx } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    const cart = { currency: 'USD' as const, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1000 }] };
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });

    saveCurrentCart(ctx, cart);
    expect(() => postSaleDocument(ctx, cart, { tenders: [{ currency: 'USD', minor: 100 }], changeCurrency: 'USD' })).toThrow();
    expect(currentCart(ctx)).not.toBeNull();
    postSaleDocument(ctx, cart, { tenders: [{ currency: 'USD', minor: 250 }], changeCurrency: 'USD' });
    expect(currentCart(ctx)).toBeNull();

    saveCurrentCart(ctx, cart);
    parkCart(ctx, cart, 'later');
    expect(currentCart(ctx)).toBeNull();
  });
});

describe('the purchase being typed in', () => {
  it('is kept until it is posted, and needs the purchase permission', async () => {
    const { ctx } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    const sup = makeSupplier(ctx, 'SUP1');
    const form = { kind: 'purchase', supplierId: sup, currency: 'USD', lines: [{ itemId: soap, qty: '10', value: '1.50' }], paidUsd: '', invoiceNo: 'A-7' };

    expect(currentPurchase(ctx)).toBeNull();
    saveCurrentPurchase(ctx, form);
    expect(currentPurchase(ctx)).toEqual(form);
    saveCurrentPurchase(ctx, null);
    expect(currentPurchase(ctx)).toBeNull();

    saveCurrentPurchase(ctx, form);
    postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 10_000, unitCostE4: 15_000 }], payment: { tenders: [], changeCurrency: 'USD', credit: true } });
    expect(currentPurchase(ctx)).toBeNull();

    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    expect(() => saveCurrentPurchase(ctx, form)).toThrow(/permission/);
  });
});
