/**
 * Settings. Shop-wide settings live in the synced `settings` table (one row per key,
 * deterministic id so every till edits the same row). Device-only settings (printer,
 * backup folder, API address) live in `local_state` and never sync.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { settings as settingsTable } from '@azizpos/db/sqlite';
import { DEFAULT_CASH_ROUNDING, DEFAULT_PRICE_ROUNDING, type CashRoundingConfig, type PriceRounding } from '@azizpos/core';
import type { AppContext } from './context';
import { seedId } from './ids';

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
  'books.lockDate': number | null;
  'catalog.showBatchFields': boolean;
  'catalog.showSerialFields': boolean;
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
  'books.lockDate': null,
  'catalog.showBatchFields': false,
  'catalog.showSerialFields': false,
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
};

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
    ctx.audit('settings.change', { entity: 'settings', entityId: id, details: { key, value: key === 'shop.logoDataUrl' ? '(image)' : value } });
  });
}

export function getDeviceSettings(ctx: AppContext): DeviceSettings {
  return { ...DEVICE_DEFAULTS, ...(ctx.getLocal<Partial<DeviceSettings>>('deviceSettings') ?? {}) };
}

export function setDeviceSettings(ctx: AppContext, patch: Partial<DeviceSettings>): DeviceSettings {
  const next = { ...getDeviceSettings(ctx), ...patch };
  ctx.setLocal('deviceSettings', next);
  return next;
}
