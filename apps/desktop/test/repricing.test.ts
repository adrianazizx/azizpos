import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { makeItem, RETAIL } from './fixtures';
import { applyReprice, previewReprice, resolveConflict } from '../src/main/services/repricing';
import { postAdjustmentDocument } from '../src/main/services/inventory';
import { setRate } from '../src/main/services/rates';

describe('repricing SYP prices', () => {
  it('by percent and to restore a USD margin; USD prices are untouched', async () => {
    const { ctx, clock } = await newShop();
    const a = makeItem(ctx, { code: 'A', nameAr: 'أ', priceUsdE4: 2_880_000, currency: 'SYP' }); // 288.00 SYP
    makeItem(ctx, { code: 'U', nameAr: 'دولار', priceUsdE4: 25_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: a, deltaQtyE3: 10_000, costUsd: 2_000 }] }); // $2.00 each
    clock.advance(1000);
    setRate(ctx, { rateE4: 1_250_000 });

    const pct = previewReprice(ctx, { priceLevelId: RETAIL, mode: 'percent', bps: 870 }); // +8.7%
    expect(pct).toHaveLength(1);
    expect(pct[0]).toMatchObject({ oldE4: 2_880_000, newE4: 3_130_000 }); // 313.06 -> 313.00 (step 1.00)

    // Restore a 25% margin over $2.00 => $2.50 x 125 = 312.50 -> 313.00 (rounded up).
    const margin = previewReprice(ctx, { priceLevelId: RETAIL, mode: 'margin', bps: 2_500 });
    expect(margin[0]).toMatchObject({ newE4: 3_130_000, costUsdE4: 20_000 });
    expect(applyReprice(ctx, { priceLevelId: RETAIL, mode: 'margin', bps: 2_500 })).toBe(1);
    expect(previewReprice(ctx, { priceLevelId: RETAIL, mode: 'margin', bps: 2_500 })).toHaveLength(0);
    const audit = ctx.sqlite.prepare("SELECT count(*) n FROM audit_log WHERE action = 'price.reprice'").get() as { n: number };
    expect(audit.n).toBe(1);
  });

  it('a manager resolves a sync conflict', async () => {
    const { ctx } = await newShop();
    const c = ctx.repo.insert('sync_conflicts', { kind: 'duplicate_code', entity: 'items', entityId: 'x', otherEntityId: 'y', details: null, resolvedAt: null, resolvedBy: null, resolution: null });
    resolveConflict(ctx, { id: c.id, resolution: 'merged by hand' });
    expect(ctx.repo.getById('sync_conflicts', c.id)?.resolution).toBe('merged by hand');
  });
});
