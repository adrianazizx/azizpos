/** Permission keys (spec §9). Roles hold a list of these. */
export const PERMISSIONS = [
  'sale.create',
  'sale.credit',
  'sale.credit_over_limit',
  'sale.return',
  'sale.discount_above_limit',
  'sale.void_draft',
  'sale.price_override',
  'price.edit',
  'cost.view',
  'rate.set',
  'drawer.open_no_sale',
  'shift.manage',
  'purchase.post',
  'stock.adjust',
  'stocktake.post',
  'catalog.edit',
  'party.edit',
  'party.create',
  'voucher.post',
  'journal.post',
  'lockdate.set',
  'reports.view',
  'reports.financial',
  'audit.view',
  'import.run',
  'users.manage',
  'settings.manage',
  'backup.create',
  'backup.restore',
  'sync.manage',
  'clock.override',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const all = [...PERMISSIONS];
const without = (...p: Permission[]) => all.filter((x) => !p.includes(x));

/** Built-in roles. Custom roles can be created by the owner. */
export const SYSTEM_ROLES: readonly {
  key: string;
  nameAr: string;
  nameEn: string;
  permissions: Permission[];
  maxDiscountBps: number;
}[] = [
  { key: 'owner', nameAr: 'المالك', nameEn: 'Owner', permissions: all, maxDiscountBps: 10_000 },
  {
    key: 'manager',
    nameAr: 'مدير',
    nameEn: 'Manager',
    permissions: without('users.manage', 'backup.restore', 'lockdate.set', 'settings.manage'),
    maxDiscountBps: 3_000,
  },
  {
    key: 'cashier',
    nameAr: 'كاشير',
    nameEn: 'Cashier',
    permissions: ['sale.create', 'sale.credit', 'party.create', 'shift.manage', 'backup.create'],
    maxDiscountBps: 500,
  },
  {
    key: 'stock_keeper',
    nameAr: 'أمين مستودع',
    nameEn: 'Stock keeper',
    permissions: ['purchase.post', 'stock.adjust', 'stocktake.post', 'catalog.edit', 'cost.view', 'reports.view', 'backup.create'],
    maxDiscountBps: 0,
  },
  {
    key: 'accountant',
    nameAr: 'محاسب',
    nameEn: 'Accountant',
    permissions: ['voucher.post', 'journal.post', 'party.edit', 'cost.view', 'reports.view', 'reports.financial', 'audit.view', 'backup.create'],
    maxDiscountBps: 0,
  },
];
