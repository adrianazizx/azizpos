/**
 * Label templates (designed by the owner, stored as one synced shop setting) and the data a
 * label shows for an item. Rendering lives in src/shared/labels.ts, printing in printing.ts.
 */
import { z } from 'zod';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { barcodes, categories, itemUnits, items } from '@azizpos/db/sqlite';
import { formatScaled, priceCheckUrl } from '@azizpos/core';
import { effectiveLabelTemplates, LABEL_FIELDS, LABEL_LIMITS, type LabelItemData, type LabelTemplate } from '../../shared/labels';
import { DEFAULT_API_URL } from '../../shared/cloud';
import type { AppContext } from './context';
import { AppError, assert } from './errors';
import { findPrice, listPriceLevels } from './catalog';
import { getDeviceSettings, getShopSettings, setShopSetting } from './settings';

const L = LABEL_LIMITS;

const elementSchema = z.object({
  id: z.string().min(1).max(60),
  field: z.enum(LABEL_FIELDS),
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  w: z.number().int().min(L.minBox),
  h: z.number().int().min(L.minBox),
  fontPt: z.number().int().min(L.minFont).max(L.maxFont),
  bold: z.boolean(),
  align: z.enum(['left', 'center', 'right']),
  prefix: z.string().max(60),
  text: z.string().max(200).optional(),
  priceLevelId: z.string().max(60).nullable().optional(),
  showDigits: z.boolean().optional(),
});

export const labelTemplateSchema = z
  .object({
    id: z.string().min(1).max(60),
    name: z.string().trim().min(1).max(60),
    width: z.number().int().min(L.minWidth).max(L.maxWidth),
    height: z.number().int().min(L.minHeight).max(L.maxHeight),
    elements: z.array(elementSchema).max(L.maxElements),
  })
  .superRefine((t, c) => {
    const ids = new Set<string>();
    t.elements.forEach((e, i) => {
      if (e.x + e.w > t.width || e.y + e.h > t.height) c.addIssue({ code: 'custom', path: ['elements', i], message: 'outside' });
      if (ids.has(e.id)) c.addIssue({ code: 'custom', path: ['elements', i, 'id'], message: 'duplicate' });
      ids.add(e.id);
    });
  });

/** The saved templates (never empty, with a price-check QR sticker: T79) and the default one. */
export function labelTemplates(ctx: AppContext): { templates: readonly LabelTemplate[]; defaultId: string } {
  const s = getShopSettings(ctx);
  const templates = effectiveLabelTemplates(s['labels.templates']);
  const defaultId = templates.some((t) => t.id === s['labels.defaultTemplateId']) ? s['labels.defaultTemplateId'] : (templates[0] as LabelTemplate).id;
  return { templates, defaultId };
}

/** A template by id, or the default one. */
export function labelTemplate(ctx: AppContext, id?: string | null): LabelTemplate {
  const { templates, defaultId } = labelTemplates(ctx);
  const t = templates.find((x) => x.id === (id ?? defaultId));
  if (!t) throw new AppError('errors.not_found');
  return t;
}

/** Add or replace a template (by id). */
export function saveLabelTemplate(ctx: AppContext, raw: unknown): LabelTemplate {
  ctx.require('catalog.edit');
  const parsed = labelTemplateSchema.safeParse(raw);
  if (!parsed.success) throw new AppError('errors.label_template_invalid');
  const t: LabelTemplate = parsed.data;
  const levels = new Set(listPriceLevels(ctx).map((l) => l.id));
  for (const e of t.elements) if (e.field === 'price' && e.priceLevelId) assert(levels.has(e.priceLevelId), 'errors.label_template_invalid');
  const { templates } = labelTemplates(ctx);
  const exists = templates.some((x) => x.id === t.id);
  assert(exists || templates.length < L.maxTemplates, 'errors.label_too_many_templates', { max: L.maxTemplates });
  setShopSetting(ctx, 'labels.templates', exists ? templates.map((x) => (x.id === t.id ? t : x)) : [...templates, t]);
  return t;
}

export function deleteLabelTemplate(ctx: AppContext, id: string): void {
  ctx.require('catalog.edit');
  const { templates, defaultId } = labelTemplates(ctx);
  assert(templates.some((t) => t.id === id), 'errors.not_found');
  assert(templates.length > 1, 'errors.label_last_template');
  const rest = templates.filter((t) => t.id !== id);
  ctx.repo.tx(() => {
    setShopSetting(ctx, 'labels.templates', rest);
    if (id === defaultId) setShopSetting(ctx, 'labels.defaultTemplateId', (rest[0] as LabelTemplate).id);
  });
}

export function setDefaultLabelTemplate(ctx: AppContext, id: string): void {
  ctx.require('catalog.edit');
  assert(labelTemplates(ctx).templates.some((t) => t.id === id), 'errors.not_found');
  setShopSetting(ctx, 'labels.defaultTemplateId', id);
}

const qtyText = (e3: number) => formatScaled(BigInt(e3), 3).replace(/\.?0+$/, '');

/**
 * What a label shows for an item in one unit (the base unit when none is given). The barcode
 * is the unit's own; a base unit without one falls back to the item code (a scan of the code
 * finds the base unit); a bigger unit without one gets '' (its label would scan as one piece).
 */
export function labelItemData(ctx: AppContext, itemId: string, unitId?: string | null, lang: 'ar' | 'en' = 'ar'): LabelItemData {
  const item = ctx.db.select().from(items).where(eq(items.id, itemId)).get();
  if (!item || item.deletedAt) throw new AppError('errors.not_found');
  const unit =
    (unitId ? ctx.db.select().from(itemUnits).where(and(eq(itemUnits.id, unitId), eq(itemUnits.itemId, itemId), isNull(itemUnits.deletedAt))).get() : undefined) ??
    ctx.db.select().from(itemUnits).where(and(eq(itemUnits.itemId, itemId), eq(itemUnits.isBase, true), isNull(itemUnits.deletedAt))).get();
  if (!unit) throw new AppError('errors.not_found');
  const own = ctx.db
    .select({ b: barcodes.barcode })
    .from(barcodes)
    .where(and(eq(barcodes.itemId, itemId), eq(barcodes.unitId, unit.id), isNull(barcodes.deletedAt)))
    .orderBy(asc(barcodes.createdAt), asc(barcodes.id))
    .get();
  const category = item.categoryId ? ctx.db.select().from(categories).where(eq(categories.id, item.categoryId)).get() : undefined;
  const s = getShopSettings(ctx);
  const pick = (r: { nameAr: string; nameEn: string | null }) => (lang === 'en' && r.nameEn ? r.nameEn : r.nameAr);
  const prices: Record<string, { currency: 'USD' | 'SYP'; priceE4: number } | null> = {};
  for (const level of listPriceLevels(ctx)) {
    const p = findPrice(ctx, itemId, unit.id, level.id, level.id);
    prices[level.id] = p ? { currency: p.currency, priceE4: p.priceE4 } : null;
  }
  return {
    nameAr: item.nameAr,
    nameEn: item.nameEn,
    code: item.code,
    barcode: own?.b ?? (unit.isBase ? item.code : ''),
    unit: pick(unit),
    unitFactor: unit.isBase ? null : qtyText(unit.factorE3),
    category: category && !category.deletedAt ? pick(category) : null,
    notes: item.notes,
    // The cloud this till syncs with; the public address until it is enrolled (src/shared/cloud.ts).
    priceCheckUrl: priceCheckUrl(getDeviceSettings(ctx).apiUrl ?? DEFAULT_API_URL, item.id),
    prices,
    defaultPriceLevelId: s['sales.defaultPriceLevelId'],
    shopName: lang === 'en' && s['shop.nameEn'] ? s['shop.nameEn'] : s['shop.nameAr'],
    shopPhone: s['shop.phone'],
    date: ctx.now(),
  };
}
