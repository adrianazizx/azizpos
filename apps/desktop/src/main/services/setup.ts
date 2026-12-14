/**
 * First-run setup.
 *  - New shop: seed the shop-wide rows (deterministic ids), this till's rows, the owner and
 *    the first exchange rate. Works fully offline.
 *  - Join an existing shop (second till): enrol with the cloud, download the snapshot, then
 *    create only this till's rows (see sync service).
 */
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { accounts, cashBoxes } from '@azizpos/db/sqlite';
import type { EntityName } from '@azizpos/schema';
import type { NewRow } from '../repo/repo';
import type { AppContext, DeviceIdentity } from './context';
import { DEFAULT_CHART } from './chart';
import { MAIN_BRANCH_ID, newId, seedId } from './ids';
import { SYSTEM_ROLES } from './permissions';
import { hashSecret } from './auth';
import { setShopSetting } from './settings';
import { AppError } from './errors';

export const setupInput = z.object({
  shopNameAr: z.string().trim().min(1).max(120),
  shopNameEn: z.string().trim().max(120).default(''),
  ownerUsername: z.string().trim().min(2).max(40).regex(/^[\p{L}\p{N}._-]+$/u),
  ownerDisplayName: z.string().trim().min(1).max(80),
  ownerPassword: z.string().min(6).max(200),
  ownerPin: z.string().regex(/^\d{4,8}$/).nullable().default(null),
  deviceCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,4}$/),
  deviceName: z.string().trim().min(1).max(60),
  initialRateE4: z.number().int().positive(),
});
export type SetupInput = z.infer<typeof setupInput>;

export const WAREHOUSE_MAIN_ID = seedId('warehouse:main');
export const PRICE_LEVELS = [
  { key: 'retail', code: 'R', nameAr: 'مفرق', nameEn: 'Retail', sort: 0 },
  { key: 'wholesale', code: 'W', nameAr: 'جملة', nameEn: 'Wholesale', sort: 1 },
  { key: 'half_wholesale', code: 'H', nameAr: 'نصف جملة', nameEn: 'Half wholesale', sort: 2 },
] as const;

export const accountIdForCode = (code: string): string => seedId(`account:${code}`);
export const roleIdForKey = (key: string): string => seedId(`role:${key}`);

/** Insert a deterministic seed row only if it is not there yet (idempotent across tills). */
function seedRow<E extends EntityName>(ctx: AppContext, entity: E, row: NewRow<E> & { id: string }): void {
  if (!ctx.repo.getById(entity, row.id)) ctx.repo.insert(entity, row);
}

/** Shop-wide rows every till shares. */
export function seedShop(ctx: AppContext): void {
  seedRow(ctx, 'branches', { id: MAIN_BRANCH_ID, code: 'MAIN', nameAr: 'الفرع الرئيسي', nameEn: 'Main branch' });
  seedRow(ctx, 'warehouses', { id: WAREHOUSE_MAIN_ID, code: 'MAIN', nameAr: 'المستودع الرئيسي', nameEn: 'Main warehouse', isDefault: true, active: true });
  for (const pl of PRICE_LEVELS) {
    seedRow(ctx, 'price_levels', { id: seedId(`price_level:${pl.key}`), code: pl.code, nameAr: pl.nameAr, nameEn: pl.nameEn, sort: pl.sort });
  }
  for (const r of SYSTEM_ROLES) {
    seedRow(ctx, 'roles', { id: roleIdForKey(r.key), key: r.key, nameAr: r.nameAr, nameEn: r.nameEn, isSystem: true, permissions: [...r.permissions], maxDiscountBps: r.maxDiscountBps });
  }
  for (const a of DEFAULT_CHART) {
    seedRow(ctx, 'accounts', {
      id: accountIdForCode(a.code),
      code: a.code,
      nameAr: a.nameAr,
      nameEn: a.nameEn,
      type: a.type,
      parentId: a.parent ? accountIdForCode(a.parent) : null,
      role: a.role ?? null,
      currency: a.currency ?? null,
      isGroup: a.isGroup ?? false,
      active: true,
    });
  }
  seedRow(ctx, 'cash_boxes', { id: seedId('cashbox:safe:USD'), deviceId: null, kind: 'safe', currency: 'USD', nameAr: 'الخزنة - دولار', nameEn: 'Safe - USD', accountId: accountIdForCode('1101'), active: true });
  seedRow(ctx, 'cash_boxes', { id: seedId('cashbox:safe:SYP'), deviceId: null, kind: 'safe', currency: 'SYP', nameAr: 'الخزنة - ليرة', nameEn: 'Safe - SYP', accountId: accountIdForCode('1102'), active: true });
}

/**
 * The till's cash-box name. A device is often already called "الصندوق ١" / "Till 1": then the name
 * is used as it is instead of "صندوق الصندوق ١". An Arabic device name gives the English name
 * "Till <device code>" rather than mixing scripts.
 */
export function tillName(deviceName: string, lang: 'ar' | 'en', deviceCode: string): string {
  const name = deviceName.trim();
  if (lang === 'ar') return /^(ال)?صندوق/.test(name) ? name : `صندوق ${name}`;
  if (/[\u0600-\u06FF]/.test(name)) return `Till ${deviceCode}`;
  return /^till\b/i.test(name) ? name : `Till ${name}`;
}

/** This till's rows: the device itself and one till cash box (with its account) per currency. */
export function seedDevice(ctx: AppContext, id: DeviceIdentity): void {
  if (!ctx.repo.getById('devices', id.deviceId)) {
    ctx.repo.insert('devices', { id: id.deviceId, code: id.deviceCode, name: id.deviceName, defaultWarehouseId: WAREHOUSE_MAIN_ID, active: true });
  }
  for (const [n, currency] of [
    [1, 'USD'],
    [2, 'SYP'],
  ] as const) {
    const existing = ctx.db
      .select()
      .from(cashBoxes)
      .where(and(eq(cashBoxes.deviceId, id.deviceId), eq(cashBoxes.currency, currency), isNull(cashBoxes.deletedAt)))
      .get();
    if (existing) continue;
    const code = `11${id.deviceCode}${n}`;
    const acc = ctx.db.select().from(accounts).where(eq(accounts.code, code)).get();
    const accountId =
      acc?.id ??
      ctx.repo.insert('accounts', {
        code,
        nameAr: `${tillName(id.deviceName, 'ar', id.deviceCode)} - ${currency === 'USD' ? 'دولار' : 'ليرة'}`,
        nameEn: `${tillName(id.deviceName, 'en', id.deviceCode)} - ${currency}`,
        type: 'asset',
        parentId: accountIdForCode('11'),
        role: 'cash',
        currency,
        isGroup: false,
        active: true,
      }).id;
    ctx.repo.insert('cash_boxes', {
      deviceId: id.deviceId,
      kind: 'till',
      currency,
      nameAr: `${tillName(id.deviceName, 'ar', id.deviceCode)} - ${currency === 'USD' ? 'دولار' : 'ليرة'}`,
      nameEn: `${tillName(id.deviceName, 'en', id.deviceCode)} - ${currency}`,
      accountId,
      active: true,
    });
  }
}

/** Set up a brand-new shop on this till. */
export async function setupNewShop(ctx: AppContext, raw: unknown): Promise<{ userId: string }> {
  if (ctx.isSetUp()) throw new AppError('errors.already_set_up');
  const input = setupInput.parse(raw);
  const passwordHash = await hashSecret(input.ownerPassword);
  const pinHash = input.ownerPin ? await hashSecret(input.ownerPin) : null;
  const identity: DeviceIdentity = { deviceId: newId(), deviceCode: input.deviceCode, deviceName: input.deviceName, branchId: MAIN_BRANCH_ID };

  return ctx.repo.tx(() => {
    ctx.setIdentity(identity);
    return ctx.asSystem(() => {
      seedShop(ctx);
      seedDevice(ctx, identity);
      setShopSetting(ctx, 'shop.nameAr', input.shopNameAr);
      if (input.shopNameEn) setShopSetting(ctx, 'shop.nameEn', input.shopNameEn);
      const owner = ctx.repo.insert('users', {
        username: input.ownerUsername.toLowerCase(),
        displayName: input.ownerDisplayName,
        passwordHash,
        pinHash,
        roleId: roleIdForKey('owner'),
        active: true,
        locale: 'ar',
      });
      ctx.repo.insert('exchange_rates', { kind: 'single', rateE4: input.initialRateE4, effectiveAt: ctx.now(), setBy: owner.id, note: 'initial' });
      ctx.audit('setup.new_shop', { details: { deviceCode: input.deviceCode, rateE4: input.initialRateE4 } });
      return { userId: owner.id };
    });
  });
}
