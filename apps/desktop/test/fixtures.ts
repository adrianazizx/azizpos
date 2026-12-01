import type { AppContext } from '../src/main/services/context';
import { saveItem } from '../src/main/services/catalog';
import { seedId } from '../src/main/services/ids';
import { saveParty } from '../src/main/services/parties';

export const RETAIL = seedId('price_level:retail');
export const WHOLESALE = seedId('price_level:wholesale');

/** Create an item priced in USD with a piece unit and optionally a carton unit. */
export function makeItem(ctx: AppContext, opts: { code: string; nameAr: string; priceUsdE4: number; barcode?: string; cartonFactor?: number; cartonPriceE4?: number; currency?: 'USD' | 'SYP' }): string {
  const units = [{ nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: opts.barcode ? [opts.barcode] : [] }];
  const prices = [{ unitIndex: 0, priceLevelId: RETAIL, currency: opts.currency ?? ('USD' as const), priceE4: opts.priceUsdE4 }];
  if (opts.cartonFactor) {
    units.push({ nameAr: 'كرتونة', nameEn: 'Carton', factorE3: opts.cartonFactor * 1000, isBase: false, barcodes: [] });
    if (opts.cartonPriceE4) prices.push({ unitIndex: 1, priceLevelId: RETAIL, currency: opts.currency ?? 'USD', priceE4: opts.cartonPriceE4 });
  }
  return saveItem(ctx, { code: opts.code, nameAr: opts.nameAr, units, prices });
}

export function makeCustomer(ctx: AppContext, code: string, creditLimitUsd: number | null = null): string {
  return saveParty(ctx, { code, nameAr: `زبون ${code}`, kind: 'customer', creditLimitUsd });
}

export function makeSupplier(ctx: AppContext, code: string): string {
  return saveParty(ctx, { code, nameAr: `مورد ${code}`, kind: 'supplier' });
}

export function baseUnitOf(ctx: AppContext, itemId: string): string {
  const r = ctx.sqlite.prepare('SELECT id FROM item_units WHERE item_id = ? AND is_base = 1').get(itemId) as { id: string };
  return r.id;
}

export function unitByName(ctx: AppContext, itemId: string, nameAr: string): string {
  const r = ctx.sqlite.prepare('SELECT id FROM item_units WHERE item_id = ? AND name_ar = ?').get(itemId, nameAr) as { id: string };
  return r.id;
}

/** Sum of journal USD must be zero for every entry. */
export function unbalancedEntries(ctx: AppContext): number {
  const r = ctx.sqlite.prepare('SELECT COUNT(*) AS n FROM (SELECT entry_id, SUM(usd) s FROM journal_lines GROUP BY entry_id HAVING s <> 0)').get() as { n: number };
  return r.n;
}

export function stockQty(ctx: AppContext, itemId: string): number {
  return (ctx.sqlite.prepare('SELECT COALESCE(SUM(qty_e3),0) AS q FROM stock_movements WHERE item_id = ?').get(itemId) as { q: number }).q;
}

export function accountBalanceUsd(ctx: AppContext, role: string): number {
  return (ctx.sqlite.prepare('SELECT COALESCE(SUM(jl.usd),0) AS u FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id WHERE a.role = ?').get(role) as { u: number }).u;
}
