import { describe, expect, it } from 'vitest';
import { convert } from '@azizpos/core';
import { newShop } from './helpers';
import { baseUnitOf, makeCustomer, makeItem, makeSupplier } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { postSaleDocument } from '../src/main/services/sales';
import { postPurchaseDocument } from '../src/main/services/inventory';
import { postSettlementVoucher } from '../src/main/services/vouchers';
import { balancesFor } from '../src/main/services/parties';
import { documentHtml } from '../src/main/services/printing';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

const RATE = 1_150_000;

/** What the Receive / Pay dialog relies on (DECISIONS T61): its preview, the printed slip, the permission. */
describe('receive from a customer, pay a supplier', () => {
  it('settles what the dialog previews, and the printed slip shows the balance left', async () => {
    const { ctx } = await newShop({ rateE4: RATE });
    const oil = makeItem(ctx, { code: 'O', nameAr: 'زيت', priceUsdE4: 60_000 });
    const cust = makeCustomer(ctx, 'C1');
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: oil, unitId: baseUnitOf(ctx, oil), qtyE3: 2_000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });
    const owedUsd = () => balancesFor(ctx, [cust]).get(cust)!.find((b) => b.ledger === 'receivable' && b.currency === 'USD')!.amount;
    expect(owedUsd()).toBe(1_200);

    // $5 cash and 115.00 SYP: the dialog's preview converts the SYP at today's rate, like the posting rule.
    const tenders = [{ currency: 'USD' as const, minor: 500 }, { currency: 'SYP' as const, minor: 11_500 }];
    const preview = tenders.reduce((a, t) => a + convert(t, 'USD', RATE).minor, 0);
    const r = postSettlementVoucher(ctx, { kind: 'receipt', partyId: cust, ledger: 'receivable', balanceCurrency: 'USD', tenders });
    expect(r.settled).toEqual({ currency: 'USD', minor: preview });
    expect(owedUsd()).toBe(1_200 - 600);

    const slip = documentHtml(ctx, r.id, 'receipt');
    expect(slip).toContain('سند قبض');
    expect(slip).toContain('6.00'); // the balance left
  });

  it('pays a supplier in full; a cashier needs a manager to post a voucher', async () => {
    const { ctx } = await newShop({ rateE4: RATE });
    const soap = makeItem(ctx, { code: 'S', nameAr: 'صابون', priceUsdE4: 25_000 });
    const sup = makeSupplier(ctx, 'V1');
    postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 10_000, unitCostE4: 15_000 }], payment: { tenders: [], changeCurrency: 'USD', credit: true } });
    const owed = -balancesFor(ctx, [sup]).get(sup)!.find((b) => b.ledger === 'payable' && b.currency === 'USD')!.amount;
    expect(owed).toBe(1_500);
    // The till pays from its own boxes, so put the cash there first.
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const cust = makeCustomer(ctx, 'C1');
    postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 6_000 }] }, { tenders: [{ currency: 'USD', minor: 1_500 }], changeCurrency: 'USD' });
    postSettlementVoucher(ctx, { kind: 'payment', partyId: sup, ledger: 'payable', balanceCurrency: 'USD', tenders: [{ currency: 'USD', minor: owed }] });
    expect(balancesFor(ctx, [sup]).get(sup)!.find((b) => b.ledger === 'payable' && b.currency === 'USD')?.amount ?? 0).toBe(0);

    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    expect(() => postSettlementVoucher(ctx, { kind: 'receipt', partyId: cust, ledger: 'receivable', balanceCurrency: 'USD', tenders: [{ currency: 'USD', minor: 100 }] })).toThrow(/permission/);
  });
});
