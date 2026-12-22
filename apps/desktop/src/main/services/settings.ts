/**
 * Settings. Shop-wide settings live in the synced `settings` table (one row per key,
 * deterministic id so every till edits the same row). Device-only settings (printer,
 * backup folder, API address) live in `local_state` and never sync.
 */
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { settings as settingsTable } from '@azizpos/db/sqlite';
import { DEFAULT_CASH_ROUNDING, DEFAULT_PRICE_ROUNDING, type CashRoundingConfig, type PriceRounding } from '@azizpos/core';
import type { AppContext } from './context';
import { seedId } from './ids';
import { DEFAULT_LABEL_TEMPLATES, DEFAULT_LABEL_TEMPLATE_ID, type LabelTemplate } from '../../shared/labels';

export interface ShopSettings {
  'shop.nameAr': string;
  'shop.nameEn': string;
  'shop.address': string;
  'shop.phone': string;
  'shop.receiptFooter': string;
  'shop.logoDataUrl': string | null;
  'currency.sypUnit': 'new' | 'old';
  'currency.digits': 'latn' | 'arab';
  'currency.priceRounding': PriceRounding;
  'currency.cashRounding': CashRoundingConfig;
  'currency.marginThresholdBps': number;
  'currency.defaultInvoiceCurrency': 'USD' | 'SYP';
  'currency.confirmRateOnShiftOpen': boolean;
  'currency.rateStaleHours': number;
  'sales.defaultPriceLevelId': string;
  'sales.allowNegativeStock': boolean;
  'sales.walkInPartyId': string | null;
  /** Items with a button on the sale screen, in order: bread, bags, anything without a barcode (T89). */
  'sales.quickItems': readonly string[];
  'books.lockDate': number | null;
  'catalog.showBatchFields': boolean;
  'catalog.showSerialFields': boolean;
  /** Label designs (one synced row for all of them; saved through services/labels.ts). */
  'labels.templates': readonly LabelTemplate[];
  'labels.defaultTemplateId': string;
}

export const SHOP_DEFAULTS: ShopSettings = {
  'shop.nameAr': 'متجري',
  'shop.nameEn': 'My shop',
  'shop.address': '',
  'shop.phone': '',
  'shop.receiptFooter': 'شكراً لزيارتكم',
  'shop.logoDataUrl': null,
  'currency.sypUnit': 'new',
  'currency.digits': 'latn',
  'currency.priceRounding': DEFAULT_PRICE_ROUNDING,
  'currency.cashRounding': DEFAULT_CASH_ROUNDING,
  'currency.marginThresholdBps': 1000,
  'currency.defaultInvoiceCurrency': 'USD',
  'currency.confirmRateOnShiftOpen': false,
  'currency.rateStaleHours': 24,
  'sales.defaultPriceLevelId': seedId('price_level:retail'),
  'sales.allowNegativeStock': true,
  'sales.walkInPartyId': null,
  'sales.quickItems': [],
  'books.lockDate': null,
  'catalog.showBatchFields': false,
  'catalog.showSerialFields': false,
  'labels.templates': DEFAULT_LABEL_TEMPLATES,
  'labels.defaultTemplateId': DEFAULT_LABEL_TEMPLATE_ID,
};

export interface DeviceSettings {
  printerName: string | null;
  printerDriver: 'html' | 'escpos';
  paperWidthMm: 58 | 80;
  autoPrint: boolean;
  openDrawerOnCash: boolean;
  receiptCopies: number;
  backupDir: string | null;
  backupKeep: number;
  apiUrl: string | null;
  syncEnabled: boolean;
  language: 'ar' | 'en';
  /** Label printer (separate from the receipt printer); the sticker size comes from the template. */
  labelPrinterName: string | null;
  labelDriver: 'html' | 'tspl' | 'zpl';
  labelDpi: 203 | 300;
  labelGapMm: number;
  /** Rotate 180° for printers that feed the stickers upside down. */
  labelFlip: boolean;
  lastLabelTemplateId: string | null;
  /** Sale screen sounds: none, only for a code that is not found (scanners beep on a read), or every scan. */
  scanSound: 'off' | 'errors' | 'all';
  /** Lock the till (back to the user list) after this many minutes without a key or click; 0 = never (T89). */
  lockAfterMinutes: number;
}

export const DEVICE_DEFAULTS: DeviceSettings = {
  printerName: null,
  printerDriver: 'html',
  paperWidthMm: 80,
  autoPrint: true,
  openDrawerOnCash: true,
  receiptCopies: 1,
  backupDir: null,
  backupKeep: 14,
  apiUrl: null,
  syncEnabled: false,
  language: 'ar',
  labelPrinterName: null,
  labelDriver: 'html',
  labelDpi: 203,
  labelGapMm: 2,
  labelFlip: false,
  lastLabelTemplateId: null,
  scanSound: 'errors',
  lockAfterMinutes: 0,
};

/** What `settings.setDevice` accepts (every key optional, unknown keys refused). */
export const deviceSettingsPatch = z
  .object({
    printerName: z.string().max(300).nullable(),
    printerDriver: z.enum(['html', 'escpos']),
    paperWidthMm: z.union([z.literal(58), z.literal(80)]),
    autoPrint: z.boolean(),
    openDrawerOnCash: z.boolean(),
    receiptCopies: z.number().int().min(1).max(10),
    backupDir: z.string().max(1000).nullable(),
    backupKeep: z.number().int().min(1).max(365),
    apiUrl: z.string().max(500).nullable(),
    syncEnabled: z.boolean(),
    language: z.enum(['ar', 'en']),
    labelPrinterName: z.string().max(300).nullable(),
    labelDriver: z.enum(['html', 'tspl', 'zpl']),
    labelDpi: z.union([z.literal(203), z.literal(300)]),
    labelGapMm: z.number().int().min(0).max(10),
    labelFlip: z.boolean(),
    lastLabelTemplateId: z.string().max(100).nullable(),
    scanSound: z.enum(['off', 'errors', 'all']),
    lockAfterMinutes: z.number().int().min(0).max(240),
  })
  .partial()
  .strict();

export function getShopSetting<K extends keyof ShopSettings>(ctx: AppContext, key: K): ShopSettings[K] {
  const row = ctx.db
    .select()
    .from(settingsTable)
    .where(and(eq(settingsTable.key, key), isNull(settingsTable.deletedAt)))
    .get();
  return row ? unwrap(row.value) as ShopSettings[K] : SHOP_DEFAULTS[key];
}

/** Values are stored wrapped ({ v: value }) so that null is a real, storable value. */
function unwrap(stored: unknown): unknown {
  return stored !== null && typeof stored === 'object' && 'v' in stored ? (stored as { v: unknown }).v : stored;
}

export function getShopSettings(ctx: AppContext): ShopSettings {
  const rows = ctx.db.select().from(settingsTable).where(isNull(settingsTable.deletedAt)).all();
  const out: Record<string, unknown> = { ...SHOP_DEFAULTS };
  for (const r of rows) if (r.key in SHOP_DEFAULTS) out[r.key] = unwrap(r.value);
  return out as unknown as ShopSettings;
}

export function setShopSetting<K extends keyof ShopSettings>(ctx: AppContext, key: K, value: ShopSettings[K]): void {
  const id = seedId(`setting:${key}`);
  ctx.repo.tx(() => {
    const existing = ctx.repo.getById('settings', id);
    const stored = { v: value };
    if (existing) ctx.repo.update('settings', id, { value: stored });
    else ctx.repo.insert('settings', { id, key, value: stored });
    ctx.audit('settings.change', { entity: 'settings', entityId: id, details: { key, value: auditValue(key, value) } });
  });
}

/** Keep audit rows small: no images, only the names of label templates. */
function auditValue(key: keyof ShopSettings, value: unknown): unknown {
  if (key === 'shop.logoDataUrl') return '(image)';
  if (key === 'labels.templates') return (value as readonly LabelTemplate[]).map((t) => t.name);
  return value;
}

export function getDeviceSettings(ctx: AppContext): DeviceSettings {
  return { ...DEVICE_DEFAULTS, ...(ctx.getLocal<Partial<DeviceSettings>>('deviceSettings') ?? {}) };
}

export function setDeviceSettings(ctx: AppContext, patch: Partial<DeviceSettings>): DeviceSettings {
  const next = { ...getDeviceSettings(ctx), ...patch };
  ctx.setLocal('deviceSettings', next);
  return next;
}
