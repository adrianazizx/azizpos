/**
 * Catalog: categories, items, units, barcodes, price levels and prices (spec §4), plus
 * search (FTS5 with Arabic normalisation, spec §8) and barcode lookup.
 */
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { and, asc, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import { barcodes, categories, itemUnits, items, priceLevels, prices, stockMovements } from '@azizpos/db/sqlite';
import { ftsQuery, normalizeArabic } from '@azizpos/core';
import type { AppContext, Approval } from './context';
import { AppError, assert } from './errors';
import { ean13CheckDigit } from '../../shared/barcode/ean13';

const currency = z.enum(['USD', 'SYP']);

export const itemInput = z.object({
  id: z.string().nullable().optional(),
  /** Empty or missing on a new item: the next code in its category is generated (DECISIONS T69). */
  code: z.string().trim().max(40).nullable().optional(),
  nameAr: z.string().trim().min(1).max(200),
  nameEn: z.string().trim().max(200).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  taxBps: z.number().int().min(0).max(10_000).default(0),
  minQtyE3: z.number().int().nonnegative().nullable().optional(),
  maxQtyE3: z.number().int().nonnegative().nullable().optional(),
  active: z.boolean().default(true),
  trackBatches: z.boolean().default(false),
  trackSerials: z.boolean().default(false),
  notes: z.string().max(2000).nullable().optional(),
  units: z
    .array(
      z.object({
        id: z.string().nullable().optional(),
        nameAr: z.string().trim().min(1).max(40),
        nameEn: z.string().trim().max(40).nullable().optional(),
        factorE3: z.number().int().positive(),
        isBase: z.boolean(),
        barcodes: z.array(z.string().trim().min(1).max(64)).default([]),
      }),
    )
    .min(1),
  /** Prices refer to units by index in `units`. */
  prices: z.array(z.object({ unitIndex: z.number().int().nonnegative(), priceLevelId: z.string(), currency, priceE4: z.number().int().nonnegative() })).default([]),
});
export type ItemInput = z.infer<typeof itemInput>;

export interface ItemDetail {
  item: typeof items.$inferSelect;
  units: (typeof itemUnits.$inferSelect & { barcodes: string[] })[];
  prices: (typeof prices.$inferSelect)[];
  stockQtyE3: number;
}

/* ---------------- Search index ---------------- */

/** Rebuild the search row of one item (names, code, barcodes; Arabic-normalised). Local only. */
export function refreshSearch(ctx: AppContext, itemId: string): void {
  ctx.sqlite.prepare('DELETE FROM items_fts WHERE item_id = ?').run(itemId);
  const item = ctx.db.select().from(items).where(eq(items.id, itemId)).get();
  if (!item || item.deletedAt) return;
  const codes = ctx.db
    .select({ b: barcodes.barcode })
    .from(barcodes)
    .where(and(eq(barcodes.itemId, itemId), isNull(barcodes.deletedAt)))
    .all()
    .map((r) => r.b);
  const body = normalizeArabic([item.code, item.nameAr, item.nameEn ?? '', ...codes].join(' '));
  ctx.sqlite.prepare('INSERT INTO items_fts (item_id, body) VALUES (?, ?)').run(itemId, body);
}

export function rebuildSearchIndex(ctx: AppContext): number {
  ctx.sqlite.prepare('DELETE FROM items_fts').run();
  const ids = ctx.db.select({ id: items.id }).from(items).where(isNull(items.deletedAt)).all();
  ctx.repo.tx(() => ids.forEach((r) => refreshSearch(ctx, r.id)));
  return ids.length;
}

/* ---------------- Queries ---------------- */

export function stockOnHand(ctx: AppContext, itemIds: readonly string[], warehouseId?: string): Map<string, number> {
  if (itemIds.length === 0) return new Map();
  const rows = ctx.db
    .select({ itemId: stockMovements.itemId, q: sql<number>`sum(${stockMovements.qtyE3})` })
    .from(stockMovements)
    .where(and(inArray(stockMovements.itemId, [...itemIds]), warehouseId ? eq(stockMovements.warehouseId, warehouseId) : undefined))
    .groupBy(stockMovements.itemId)
    .all();
  return new Map(rows.map((r) => [r.itemId, r.q]));
}

export interface ItemHit {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  active: boolean;
  stockQtyE3: number;
  /** The item's minimum stock (base units, e3), if set. */
  minQtyE3: number | null;
  basePrice: { currency: 'USD' | 'SYP'; priceE4: number } | null;
}

function hits(ctx: AppContext, ids: string[], priceLevelId: string | null): ItemHit[] {
  if (ids.length === 0) return [];
  const rows = ctx.db.select().from(items).where(inArray(items.id, ids)).all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const stock = stockOnHand(ctx, ids);
  const baseUnits = ctx.db
    .select()
    .from(itemUnits)
    .where(and(inArray(itemUnits.itemId, ids), eq(itemUnits.isBase, true), isNull(itemUnits.deletedAt)))
    .all();
  const unitByItem = new Map(baseUnits.map((u) => [u.itemId, u.id]));
  const priceRows = priceLevelId
    ? ctx.db
        .select()
        .from(prices)
        .where(and(inArray(prices.itemId, ids), eq(prices.priceLevelId, priceLevelId), isNull(prices.deletedAt)))
        .all()
    : [];
  return ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => !!r && !r.deletedAt)
    .map((r) => {
      const p = priceRows.find((x) => x.itemId === r.id && x.unitId === unitByItem.get(r.id));
      return {
        id: r.id,
        code: r.code,
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        active: r.active,
        stockQtyE3: stock.get(r.id) ?? 0,
        minQtyE3: r.minQtyE3,
        basePrice: p ? { currency: p.currency, priceE4: p.priceE4 } : null,
      };
    });
}

/** Search by barcode, code or name (Arabic-normalised, prefix match on every word). */
export function searchItems(ctx: AppContext, input: { query: string; limit?: number; priceLevelId?: string | null; includeInactive?: boolean }): ItemHit[] {
  const limit = Math.min(input.limit ?? 30, 200);
  const q = input.query.trim();
  if (q === '') {
    const ids = ctx.db
      .select({ id: items.id })
      .from(items)
      .where(and(isNull(items.deletedAt), input.includeInactive ? undefined : eq(items.active, true)))
      .orderBy(asc(items.nameAr))
      .limit(limit)
      .all()
      .map((r) => r.id);
    return hits(ctx, ids, input.priceLevelId ?? null);
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  // Exact barcode or code first.
  ctx.db
    .select({ id: barcodes.itemId })
    .from(barcodes)
    .where(and(eq(barcodes.barcode, q), isNull(barcodes.deletedAt)))
    .all()
    .forEach((r) => push(r.id));
  ctx.db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.code, q), isNull(items.deletedAt)))
    .all()
    .forEach((r) => push(r.id));
  const fts = ftsQuery(q);
  if (fts) {
    (ctx.sqlite.prepare('SELECT item_id AS id FROM items_fts WHERE items_fts MATCH ? ORDER BY rank LIMIT ?').all(fts, limit * 2) as { id: string }[]).forEach((r) => push(r.id));
  }
  const result = hits(ctx, ids, input.priceLevelId ?? null).filter((h) => input.includeInactive || h.active);
  return result.slice(0, limit);
}

export interface BarcodeHit {
  itemId: string;
  unitId: string;
  factorE3: number;
}

/** Barcode scan: exact match on barcodes, then on item code (base unit). Must stay < 50 ms. */
export function lookupBarcode(ctx: AppContext, code: string): BarcodeHit[] {
  const c = code.trim();
  const rows = ctx.db
    .select({ itemId: barcodes.itemId, unitId: barcodes.unitId, factorE3: itemUnits.factorE3, active: items.active })
    .from(barcodes)
    .innerJoin(itemUnits, eq(itemUnits.id, barcodes.unitId))
    .innerJoin(items, eq(items.id, barcodes.itemId))
    .where(and(eq(barcodes.barcode, c), isNull(barcodes.deletedAt), isNull(items.deletedAt)))
    .all();
  if (rows.length > 0) return rows.filter((r) => r.active).map(({ itemId, unitId, factorE3 }) => ({ itemId, unitId, factorE3 }));
  const byCode = ctx.db
    .select({ itemId: items.id, unitId: itemUnits.id, factorE3: itemUnits.factorE3 })
    .from(items)
    .innerJoin(itemUnits, and(eq(itemUnits.itemId, items.id), eq(itemUnits.isBase, true), isNull(itemUnits.deletedAt)))
    .where(and(eq(items.code, c), isNull(items.deletedAt), eq(items.active, true)))
    .all();
  return byCode;
}

export interface BarcodeOwner {
  barcode: string;
  itemId: string;
  unitId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  active: boolean;
  unitNameAr: string;
}

/**
 * The items that already have these barcodes, inactive ones included (a scan cannot find those,
 * so this is what tells the item window a barcode is taken). Deleted items and `exceptItemId`
 * (the item being edited) are left out (DECISIONS T69).
 */
export function barcodeOwners(ctx: AppContext, input: { barcodes: readonly string[]; exceptItemId?: string | null }): BarcodeOwner[] {
  const codes = [...new Set(input.barcodes.map((b) => b.trim()).filter(Boolean))];
  if (codes.length === 0) return [];
  return ctx.db
    .select({ barcode: barcodes.barcode, itemId: barcodes.itemId, unitId: barcodes.unitId, code: items.code, nameAr: items.nameAr, nameEn: items.nameEn, active: items.active, unitNameAr: itemUnits.nameAr })
    .from(barcodes)
    .innerJoin(items, eq(items.id, barcodes.itemId))
    .innerJoin(itemUnits, eq(itemUnits.id, barcodes.unitId))
    .where(and(inArray(barcodes.barcode, codes), isNull(barcodes.deletedAt), isNull(items.deletedAt)))
    .all()
    .filter((r) => r.itemId !== input.exceptItemId);
}

/**
 * A new in-store EAN-13 nobody uses yet: "20" + 10 random digits + check digit. Random rather
 * than a counter because tills generate offline and device codes are letters; 10^10 values make
 * a clash between two tills before they sync practically impossible, and a clash with anything
 * already here is retried. Writes nothing: the code is saved with the item (catalog.save).
 */
export function generateBarcode(ctx: AppContext, rand: (maxExclusive: number) => number = (n) => randomInt(n)): string {
  ctx.require('catalog.edit');
  for (let attempt = 0; attempt < 50; attempt++) {
    const body = `20${String(rand(100_000)).padStart(5, '0')}${String(rand(100_000)).padStart(5, '0')}`;
    const code = `${body}${ean13CheckDigit(body)}`;
    const used =
      ctx.db.select({ id: barcodes.id }).from(barcodes).where(and(eq(barcodes.barcode, code), isNull(barcodes.deletedAt))).get() ??
      ctx.db.select({ id: items.id }).from(items).where(and(eq(items.code, code), isNull(items.deletedAt))).get();
    if (!used) return code;
  }
  throw new AppError('errors.barcode_generate_failed');
}

export function getItem(ctx: AppContext, id: string): ItemDetail {
  const item = ctx.db.select().from(items).where(eq(items.id, id)).get();
  if (!item) throw new AppError('errors.not_found');
  const units = ctx.db
    .select()
    .from(itemUnits)
    .where(and(eq(itemUnits.itemId, id), isNull(itemUnits.deletedAt)))
    .orderBy(asc(itemUnits.sort), asc(itemUnits.factorE3))
    .all();
  const bcs = ctx.db
    .select()
    .from(barcodes)
    .where(and(eq(barcodes.itemId, id), isNull(barcodes.deletedAt)))
    .all();
  const pr = ctx.db
    .select()
    .from(prices)
    .where(and(eq(prices.itemId, id), isNull(prices.deletedAt)))
    .all();
  return {
    item,
    units: units.map((u) => ({ ...u, barcodes: bcs.filter((b) => b.unitId === u.id).map((b) => b.barcode) })),
    prices: pr,
    stockQtyE3: stockOnHand(ctx, [id]).get(id) ?? 0,
  };
}

/** Price for an item/unit/level. Falls back to the retail level, then to the base-unit price x factor. */
export function findPrice(ctx: AppContext, itemId: string, unitId: string, priceLevelId: string, fallbackLevelId: string) {
  const pick = (level: string, unit: string) =>
    ctx.db
      .select()
      .from(prices)
      .where(and(eq(prices.itemId, itemId), eq(prices.unitId, unit), eq(prices.priceLevelId, level), isNull(prices.deletedAt)))
      .get();
  const direct = pick(priceLevelId, unitId) ?? pick(fallbackLevelId, unitId);
  if (direct) return { currency: direct.currency, priceE4: direct.priceE4, derived: false };
  const unit = ctx.db.select().from(itemUnits).where(eq(itemUnits.id, unitId)).get();
  const base = ctx.db
    .select()
    .from(itemUnits)
    .where(and(eq(itemUnits.itemId, itemId), eq(itemUnits.isBase, true), isNull(itemUnits.deletedAt)))
    .get();
  if (!unit || !base || base.id === unitId) return null;
  const basePrice = pick(priceLevelId, base.id) ?? pick(fallbackLevelId, base.id);
  if (!basePrice) return null;
  const e4 = Number((BigInt(basePrice.priceE4) * BigInt(unit.factorE3) + BigInt(base.factorE3) / 2n) / BigInt(base.factorE3));
  return { currency: basePrice.currency, priceE4: e4, derived: true };
}

/* ---------------- Item codes (DECISIONS T69) ---------------- */

/** Arabic-Indic and Persian digits to 0-9 (codes are typed on Arabic keyboards too). */
const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

/** One more than the highest category number ever given, deleted categories included. */
function nextCategoryNumber(ctx: AppContext): string {
  const max = ctx.db
    .select({ code: categories.code })
    .from(categories)
    .all()
    .reduce((m, r) => (r.code && /^\d+$/.test(r.code) ? Math.max(m, Number(r.code)) : m), 0);
  return String(max + 1);
}

/**
 * A category's number. A category that has none yet (made before numbers existed, or by the
 * importer) is given the next one; it is written, and synced, only with `assign`.
 */
function categoryNumber(ctx: AppContext, categoryId: string, assign: boolean): string {
  const cat = ctx.db.select({ code: categories.code, deletedAt: categories.deletedAt }).from(categories).where(eq(categories.id, categoryId)).get();
  if (!cat || cat.deletedAt) throw new AppError('errors.not_found');
  if (cat.code) return cat.code;
  const code = nextCategoryNumber(ctx);
  if (assign) ctx.repo.update('categories', categoryId, { code });
  return code;
}

/**
 * "3-0001": the category's number, a dash, and one more than the highest number after that
 * prefix in any item code. Deleted items count too, so a code is never given twice.
 */
function nextItemCode(ctx: AppContext, categoryId: string, assign: boolean): string {
  const prefix = `${categoryNumber(ctx, categoryId, assign)}-`;
  const max = ctx.db
    .select({ code: items.code })
    .from(items)
    .where(like(items.code, `${prefix}%`))
    .all()
    .map((r) => r.code.slice(prefix.length))
    .reduce((m, n) => (/^\d+$/.test(n) ? Math.max(m, Number(n)) : m), 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

/** The code a new item in this category would get now, for the item window. Writes nothing. */
export function previewItemCode(ctx: AppContext, categoryId: string): string {
  ctx.require('catalog.edit');
  return nextItemCode(ctx, categoryId, false);
}

/* ---------------- Writes ---------------- */

function assertUniqueLocally(ctx: AppContext, input: ItemInput, code: string, itemId: string | null): void {
  const codeClash = ctx.db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.code, code), isNull(items.deletedAt)))
    .all()
    .find((r) => r.id !== itemId);
  if (codeClash) throw new AppError('errors.item_code_taken', { code });
  const all = input.units.flatMap((u) => u.barcodes);
  const dup = all.find((b, i) => all.indexOf(b) !== i);
  if (dup) throw new AppError('errors.barcode_repeated', { barcode: dup });
  if (all.length > 0) {
    const clash = ctx.db
      .select({ barcode: barcodes.barcode, itemId: barcodes.itemId, code: items.code, name: items.nameAr })
      .from(barcodes)
      .innerJoin(items, eq(items.id, barcodes.itemId))
      // A deleted item keeps its barcode rows; its barcodes are free again (T69).
      .where(and(inArray(barcodes.barcode, all), isNull(barcodes.deletedAt), isNull(items.deletedAt)))
      .all()
      .find((r) => r.itemId !== itemId);
    if (clash) throw new AppError('errors.barcode_taken', { barcode: clash.barcode, name: clash.name, code: clash.code });
  }
}

/** Create or update an item with its units, barcodes and prices, in one transaction. */
export function saveItem(ctx: AppContext, raw: unknown, approval?: Approval | null): string {
  ctx.require('catalog.edit');
  const input = itemInput.parse(raw);
  assert(input.units.filter((u) => u.isBase).length === 1, 'errors.one_base_unit');
  const base = input.units.find((u) => u.isBase);
  assert(base && base.factorE3 === 1000, 'errors.base_unit_factor');

  return ctx.repo.tx(() => {
    const id = input.id ?? null;
    let code = input.code ?? '';
    if (!code) {
      // A new item without a code takes the next one in its category (T69).
      assert(!id, 'errors.code_required');
      assert(input.categoryId, 'errors.category_required');
      code = nextItemCode(ctx, input.categoryId, true);
    }
    assertUniqueLocally(ctx, input, code, id);
    const fields = {
      code,
      nameAr: input.nameAr,
      nameEn: input.nameEn ?? null,
      categoryId: input.categoryId ?? null,
      taxBps: input.taxBps,
      minQtyE3: input.minQtyE3 ?? null,
      maxQtyE3: input.maxQtyE3 ?? null,
      active: input.active,
      trackBatches: input.trackBatches,
      trackSerials: input.trackSerials,
      notes: input.notes ?? null,
    };
    const itemId = id ? (ctx.repo.update('items', id, fields), id) : ctx.repo.insert('items', fields).id;
    if (!id) ctx.audit('item.create', { entity: 'items', entityId: itemId, details: { code } });

    // Units
    const existingUnits = ctx.db
      .select()
      .from(itemUnits)
      .where(and(eq(itemUnits.itemId, itemId), isNull(itemUnits.deletedAt)))
      .all();
    const unitIds = input.units.map((u, i) => {
      const values = { itemId, nameAr: u.nameAr, nameEn: u.nameEn ?? null, factorE3: u.factorE3, isBase: u.isBase, sort: i };
      if (u.id && existingUnits.some((e) => e.id === u.id)) {
        ctx.repo.update('item_units', u.id, values);
        return u.id;
      }
      return ctx.repo.insert('item_units', values).id;
    });
    for (const e of existingUnits) if (!unitIds.includes(e.id)) ctx.repo.softDelete('item_units', e.id);

    // Barcodes
    const existingCodes = ctx.db
      .select()
      .from(barcodes)
      .where(and(eq(barcodes.itemId, itemId), isNull(barcodes.deletedAt)))
      .all();
    const wanted = input.units.flatMap((u, i) => u.barcodes.map((b) => ({ barcode: b, unitId: unitIds[i] as string })));
    for (const e of existingCodes) {
      const w = wanted.find((x) => x.barcode === e.barcode);
      if (!w) ctx.repo.softDelete('barcodes', e.id);
      else if (w.unitId !== e.unitId) ctx.repo.update('barcodes', e.id, { unitId: w.unitId });
    }
    for (const w of wanted) {
      if (!existingCodes.some((e) => e.barcode === w.barcode)) ctx.repo.insert('barcodes', { itemId, unitId: w.unitId, barcode: w.barcode });
    }

    // Prices (editing a price needs price.edit; audited with old and new values)
    const existingPrices = ctx.db
      .select()
      .from(prices)
      .where(and(eq(prices.itemId, itemId), isNull(prices.deletedAt)))
      .all();
    const wantedPrices = input.prices.map((p) => ({ ...p, unitId: unitIds[p.unitIndex] }));
    let priceChanged = false;
    for (const p of wantedPrices) {
      assert(p.unitId, 'errors.invalid_unit');
      const e = existingPrices.find((x) => x.unitId === p.unitId && x.priceLevelId === p.priceLevelId);
      if (e) {
        if (e.priceE4 !== p.priceE4 || e.currency !== p.currency) {
          if (!priceChanged) ctx.require('price.edit', approval);
          priceChanged = true;
          ctx.repo.update('prices', e.id, { priceE4: p.priceE4, currency: p.currency });
          ctx.audit('price.edit', { entity: 'prices', entityId: e.id, approval: approval ?? null, details: { itemId, unitId: p.unitId, priceLevelId: p.priceLevelId, old: { currency: e.currency, priceE4: e.priceE4 }, new: { currency: p.currency, priceE4: p.priceE4 } } });
        }
      } else {
        ctx.repo.insert('prices', { itemId, unitId: p.unitId, priceLevelId: p.priceLevelId, currency: p.currency, priceE4: p.priceE4 });
        if (id) ctx.audit('price.create', { entity: 'items', entityId: itemId, details: { unitId: p.unitId, priceLevelId: p.priceLevelId, currency: p.currency, priceE4: p.priceE4 } });
      }
    }
    for (const e of existingPrices) {
      if (!wantedPrices.some((p) => p.unitId === e.unitId && p.priceLevelId === e.priceLevelId)) ctx.repo.softDelete('prices', e.id);
    }

    refreshSearch(ctx, itemId);
    return itemId;
  });
}

/** Items used in any document can only be deactivated (spec §12). */
export function deleteItem(ctx: AppContext, id: string): 'deleted' | 'deactivated' {
  ctx.require('catalog.edit');
  return ctx.repo.tx(() => {
    const used = ctx.sqlite.prepare('SELECT 1 FROM document_lines WHERE item_id = ? LIMIT 1').get(id);
    if (used) {
      ctx.repo.update('items', id, { active: false });
      ctx.audit('item.deactivate', { entity: 'items', entityId: id });
      return 'deactivated';
    }
    ctx.repo.softDelete('items', id);
    ctx.audit('item.delete', { entity: 'items', entityId: id });
    refreshSearch(ctx, id);
    return 'deleted';
  });
}

/* ---------------- Categories and price levels ---------------- */

export function listCategories(ctx: AppContext) {
  return ctx.db.select().from(categories).where(isNull(categories.deletedAt)).orderBy(asc(categories.sort), asc(categories.nameAr)).all();
}

export function saveCategory(ctx: AppContext, raw: unknown): string {
  ctx.require('catalog.edit');
  const input = z.object({ id: z.string().nullable().optional(), parentId: z.string().nullable().optional(), nameAr: z.string().trim().min(1).max(100), nameEn: z.string().trim().max(100).nullable().optional(), sort: z.number().int().default(0), code: z.string().trim().max(12).nullable().optional() }).parse(raw);
  if (input.parentId && input.id) {
    // No cycles: walk up from the new parent.
    let p: string | null = input.parentId;
    while (p) {
      assert(p !== input.id, 'errors.category_cycle');
      p = ctx.db.select({ parentId: categories.parentId }).from(categories).where(eq(categories.id, p)).get()?.parentId ?? null;
    }
  }
  // The category's number (T69): digits only, "03" kept as "3"; one nobody else has. Left out
  // or empty: a new category takes the next number, an existing one keeps its own.
  const typed = latinDigits(input.code ?? '');
  assert(typed === '' || /^\d{1,6}$/.test(typed), 'errors.category_code_invalid');
  const code = typed ? String(Number(typed)) : null;
  if (code) {
    const clash = ctx.db
      .select({ id: categories.id, nameAr: categories.nameAr })
      .from(categories)
      .where(and(eq(categories.code, code), isNull(categories.deletedAt)))
      .all()
      .find((c) => c.id !== input.id);
    if (clash) throw new AppError('errors.category_code_taken', { code, name: clash.nameAr });
  }
  const values = { parentId: input.parentId ?? null, nameAr: input.nameAr, nameEn: input.nameEn ?? null, sort: input.sort };
  if (input.id) {
    ctx.repo.update('categories', input.id, code ? { ...values, code } : values);
    return input.id;
  }
  return ctx.repo.insert('categories', { ...values, code: code ?? nextCategoryNumber(ctx) }).id;
}

export function deleteCategory(ctx: AppContext, id: string): void {
  ctx.require('catalog.edit');
  const inUse = ctx.db.select({ id: items.id }).from(items).where(and(eq(items.categoryId, id), isNull(items.deletedAt))).get();
  const hasChildren = ctx.db.select({ id: categories.id }).from(categories).where(and(eq(categories.parentId, id), isNull(categories.deletedAt))).get();
  assert(!inUse && !hasChildren, 'errors.category_in_use');
  ctx.repo.softDelete('categories', id);
}

export function listPriceLevels(ctx: AppContext) {
  return ctx.db.select().from(priceLevels).where(isNull(priceLevels.deletedAt)).orderBy(asc(priceLevels.sort)).all();
}

export function savePriceLevel(ctx: AppContext, raw: unknown): string {
  ctx.require('catalog.edit');
  const input = z.object({ id: z.string().nullable().optional(), code: z.string().trim().min(1).max(10), nameAr: z.string().trim().min(1).max(60), nameEn: z.string().trim().min(1).max(60), sort: z.number().int().default(9) }).parse(raw);
  const values = { code: input.code, nameAr: input.nameAr, nameEn: input.nameEn, sort: input.sort };
  if (input.id) {
    ctx.repo.update('price_levels', input.id, values);
    return input.id;
  }
  return ctx.repo.insert('price_levels', values).id;
}

/** Simple list for the catalog screen (paged). */
export const listItemsInput = z.object({
  query: z.string().max(200).optional(),
  categoryId: z.string().nullable().optional(),
  /** low: at or below its minimum; negative: below zero; inactive: switched off. */
  stock: z.enum(['low', 'negative', 'inactive']).nullable().optional(),
  /** Default: best search match first, otherwise by code. */
  sort: z.enum(['code', 'name', 'stock']).nullable().optional(),
  desc: z.boolean().optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().optional(),
  includeInactive: z.boolean().optional(),
  priceLevelId: z.string().nullable().optional(),
});

/** The Items screen: search, category and stock filters, sorting. Filters apply to search results too. */
export function listItems(ctx: AppContext, raw: z.input<typeof listItemsInput>): ItemHit[] {
  const input = listItemsInput.parse(raw);
  const limit = Math.min(input.limit ?? 100, 500);
  const query = input.query?.trim() ?? '';
  const filtered = !!input.categoryId || !!input.stock || !!input.sort;
  // A search without filters keeps the search's own order (best match first).
  if (query !== '' && !filtered) return searchItems(ctx, { query, limit, includeInactive: input.includeInactive ?? true, priceLevelId: input.priceLevelId ?? null });
  const searched = query !== '' ? searchItems(ctx, { query, limit: 200, includeInactive: true }).map((h) => h.id) : null;
  if (searched?.length === 0) return [];

  const where = ['i.deleted_at IS NULL'];
  const args: (string | number)[] = [];
  if (searched) {
    where.push(`i.id IN (${searched.map(() => '?').join(',')})`);
    args.push(...searched);
  }
  if (input.categoryId) {
    where.push('i.category_id = ?');
    args.push(input.categoryId);
  }
  if (input.stock === 'inactive') where.push('i.active = 0');
  else if (input.includeInactive === false || input.stock) where.push('i.active = 1');
  if (input.stock === 'negative') where.push('COALESCE(s.qty, 0) < 0');
  if (input.stock === 'low') where.push('i.min_qty_e3 IS NOT NULL AND COALESCE(s.qty, 0) <= i.min_qty_e3');
  const dir = input.desc ? 'DESC' : 'ASC';
  const order = input.sort === 'name' ? `i.name_ar ${dir}, i.code` : input.sort === 'stock' ? `COALESCE(s.qty, 0) ${dir}, i.code` : `i.code ${dir}`;
  const ids = (
    ctx.sqlite
      .prepare(
        `SELECT i.id AS id FROM items i
           LEFT JOIN (SELECT item_id, SUM(qty_e3) AS qty FROM stock_movements GROUP BY item_id) s ON s.item_id = i.id
          WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, input.offset ?? 0) as { id: string }[]
  ).map((r) => r.id);
  return hits(ctx, ids, input.priceLevelId ?? null);
}

export function countItems(ctx: AppContext): number {
  return ctx.db.select({ n: sql<number>`count(*)` }).from(items).where(isNull(items.deletedAt)).get()?.n ?? 0;
}

/** Items as the search shows them, in the order asked for (the quick-item buttons, DECISIONS T89). */
export function itemHits(ctx: AppContext, ids: readonly string[], priceLevelId: string | null): ItemHit[] {
  return hits(ctx, [...ids], priceLevelId);
}
