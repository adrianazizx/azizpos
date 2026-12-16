/**
 * SQLite schema (desktop). Property names are camelCase; the database uses
 * snake_case via Drizzle's `casing: 'snake_case'`.
 *
 * Money: integer minor units. Unit prices/costs: integer e4. Quantities: integer e3.
 * Times: integer epoch milliseconds. Every SYNCED table carries the common columns.
 *
 * Keep in step with ../pg/schema.ts — the parity test fails otherwise.
 */
import type { DocumentType } from '../constants';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const synced = () => ({
  id: text().primaryKey(),
  branchId: text().notNull(),
  createdAt: integer().notNull(),
  createdBy: text(),
  originDeviceId: text().notNull(),
  updatedAt: integer().notNull(),
  deletedAt: integer(),
  serverSeq: integer(),
});

const bool = () => integer({ mode: 'boolean' });
const json = <T>() => text({ mode: 'json' }).$type<T>();

/* ---------------- Organisation ---------------- */

export const branches = sqliteTable('branches', {
  ...synced(),
  code: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
});

export const warehouses = sqliteTable('warehouses', {
  ...synced(),
  code: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  isDefault: bool().notNull().default(false),
  active: bool().notNull().default(true),
});

export const devices = sqliteTable('devices', {
  ...synced(),
  code: text().notNull(),
  name: text().notNull(),
  defaultWarehouseId: text(),
  active: bool().notNull().default(true),
});

export const accounts = sqliteTable(
  'accounts',
  {
    ...synced(),
    code: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    type: text().notNull().$type<'asset' | 'liability' | 'equity' | 'income' | 'expense'>(),
    parentId: text(),
    role: text(),
    currency: text(),
    isGroup: bool().notNull().default(false),
    active: bool().notNull().default(true),
  },
  (t) => [index('accounts_role_idx').on(t.role)],
);

export const cashBoxes = sqliteTable('cash_boxes', {
  ...synced(),
  deviceId: text(),
  kind: text().notNull().$type<'till' | 'safe'>(),
  currency: text().notNull().$type<'USD' | 'SYP'>(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  accountId: text().notNull(),
  active: bool().notNull().default(true),
});

export const settings = sqliteTable(
  'settings',
  {
    ...synced(),
    key: text().notNull(),
    value: json<unknown>().notNull(),
  },
  (t) => [index('settings_key_idx').on(t.key)],
);

/* ---------------- People ---------------- */

export const roles = sqliteTable('roles', {
  ...synced(),
  key: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  isSystem: bool().notNull().default(false),
  permissions: json<string[]>().notNull(),
  maxDiscountBps: integer().notNull().default(0),
});

export const users = sqliteTable(
  'users',
  {
    ...synced(),
    username: text().notNull(),
    displayName: text().notNull(),
    passwordHash: text(),
    pinHash: text(),
    roleId: text().notNull(),
    active: bool().notNull().default(true),
    locale: text().notNull().default('ar'),
  },
  (t) => [index('users_username_idx').on(t.username)],
);

export const parties = sqliteTable(
  'parties',
  {
    ...synced(),
    code: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text(),
    kind: text().notNull().$type<'customer' | 'supplier' | 'both'>(),
    phone: text(),
    address: text(),
    creditLimitUsd: integer(),
    defaultPriceLevelId: text(),
    defaultCurrency: text().$type<'USD' | 'SYP'>(),
    notes: text(),
    active: bool().notNull().default(true),
  },
  (t) => [index('parties_code_idx').on(t.code)],
);

/* ---------------- Catalog ---------------- */

export const categories = sqliteTable('categories', {
  ...synced(),
  parentId: text(),
  nameAr: text().notNull(),
  nameEn: text(),
  /** Number in front of the codes of new items in this category ("3" -> 3-0001). Null until first needed (DECISIONS T69). */
  code: text(),
  sort: integer().notNull().default(0),
});

export const items = sqliteTable(
  'items',
  {
    ...synced(),
    code: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text(),
    categoryId: text(),
    taxBps: integer().notNull().default(0),
    minQtyE3: integer('min_qty_e3'),
    maxQtyE3: integer('max_qty_e3'),
    active: bool().notNull().default(true),
    trackBatches: bool().notNull().default(false),
    trackSerials: bool().notNull().default(false),
    notes: text(),
  },
  (t) => [index('items_code_idx').on(t.code), index('items_category_idx').on(t.categoryId)],
);

export const itemUnits = sqliteTable(
  'item_units',
  {
    ...synced(),
    itemId: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text(),
    /** Base units per one of this unit, e3. Base unit = 1000. A dozen = 12000. */
    factorE3: integer('factor_e3').notNull(),
    isBase: bool().notNull().default(false),
    sort: integer().notNull().default(0),
  },
  (t) => [index('item_units_item_idx').on(t.itemId)],
);

export const barcodes = sqliteTable(
  'barcodes',
  {
    ...synced(),
    itemId: text().notNull(),
    unitId: text().notNull(),
    barcode: text().notNull(),
  },
  (t) => [index('barcodes_barcode_idx').on(t.barcode), index('barcodes_item_idx').on(t.itemId)],
);

export const priceLevels = sqliteTable('price_levels', {
  ...synced(),
  code: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  sort: integer().notNull().default(0),
});

export const prices = sqliteTable(
  'prices',
  {
    ...synced(),
    itemId: text().notNull(),
    unitId: text().notNull(),
    priceLevelId: text().notNull(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    priceE4: integer('price_e4').notNull(),
  },
  (t) => [index('prices_item_idx').on(t.itemId, t.unitId, t.priceLevelId)],
);

/* ---------------- Rates ---------------- */

export const exchangeRates = sqliteTable(
  'exchange_rates',
  {
    ...synced(),
    kind: text().notNull().$type<'single' | 'buy' | 'sell'>(),
    rateE4: integer('rate_e4').notNull(),
    effectiveAt: integer().notNull(),
    setBy: text().notNull(),
    note: text(),
  },
  (t) => [index('exchange_rates_effective_idx').on(t.kind, t.effectiveAt)],
);

/* ---------------- Documents ---------------- */

export { DOCUMENT_TYPES, type DocumentType } from '../constants';

export const documents = sqliteTable(
  'documents',
  {
    ...synced(),
    deviceId: text().notNull(),
    type: text().notNull().$type<DocumentType>(),
    status: text().notNull().$type<'draft' | 'posted'>(),
    number: text(),
    docDate: integer().notNull(),
    postedAt: integer(),
    partyId: text(),
    warehouseId: text(),
    toWarehouseId: text(),
    cashBoxId: text(),
    toCashBoxId: text(),
    shiftId: text(),
    userId: text().notNull(),
    originalDocumentId: text(),
    priceLevelId: text(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    rateE4: integer('rate_e4').notNull(),
    gross: integer().notNull().default(0),
    lineDiscounts: integer().notNull().default(0),
    invoiceDiscount: integer().notNull().default(0),
    net: integer().notNull().default(0),
    tax: integer().notNull().default(0),
    roundingAdjustment: integer().notNull().default(0),
    total: integer().notNull().default(0),
    totalUsd: integer().notNull().default(0),
    settlementRounding: integer().notNull().default(0),
    settlementRoundingUsd: integer().notNull().default(0),
    debtCurrency: text().$type<'USD' | 'SYP'>(),
    debtAmount: integer().notNull().default(0),
    debtUsd: integer().notNull().default(0),
    notes: text(),
    data: json<Record<string, unknown>>(),
  },
  (t) => [
    index('documents_type_date_idx').on(t.type, t.docDate),
    index('documents_party_idx').on(t.partyId),
    index('documents_shift_idx').on(t.shiftId),
    index('documents_number_idx').on(t.number),
    index('documents_status_idx').on(t.status),
    // Clock guard: latest document posted by this device (DECISIONS T14).
    index('documents_origin_posted_idx').on(t.originDeviceId, t.postedAt),
  ],
);

export const documentLines = sqliteTable(
  'document_lines',
  {
    ...synced(),
    documentId: text().notNull(),
    lineNo: integer().notNull(),
    itemId: text(),
    unitId: text(),
    qtyE3: integer('qty_e3').notNull().default(0),
    factorE3: integer('factor_e3').notNull().default(1000),
    baseQtyE3: integer('base_qty_e3').notNull().default(0),
    priceCurrency: text().$type<'USD' | 'SYP'>(),
    originalPriceE4: integer('original_price_e4'),
    unitPriceE4: integer('unit_price_e4').notNull().default(0),
    discountKind: text().$type<'percent' | 'amount'>(),
    discountValue: integer(),
    lineDiscount: integer().notNull().default(0),
    invoiceDiscountShare: integer().notNull().default(0),
    net: integer().notNull().default(0),
    taxBps: integer().notNull().default(0),
    tax: integer().notNull().default(0),
    costUsd: integer().notNull().default(0),
    accountId: text(),
    partyId: text(),
    currency: text().$type<'USD' | 'SYP'>(),
    amount: integer().notNull().default(0),
    systemQtyE3: integer('system_qty_e3'),
    countedQtyE3: integer('counted_qty_e3'),
    originalLineId: text(),
    batchNo: text(),
    expiryDate: integer(),
    serialNo: text(),
    notes: text(),
  },
  (t) => [index('document_lines_doc_idx').on(t.documentId), index('document_lines_item_idx').on(t.itemId)],
);

export const documentPayments = sqliteTable(
  'document_payments',
  {
    ...synced(),
    documentId: text().notNull(),
    kind: text().notNull().$type<'tender' | 'change'>(),
    cashBoxId: text().notNull(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    amount: integer().notNull(),
    rateE4: integer('rate_e4').notNull(),
    usd: integer().notNull(),
  },
  (t) => [index('document_payments_doc_idx').on(t.documentId)],
);

/* ---------------- Stock ---------------- */

export const stockMovements = sqliteTable(
  'stock_movements',
  {
    ...synced(),
    documentId: text().notNull(),
    lineId: text(),
    itemId: text().notNull(),
    warehouseId: text().notNull(),
    /** Signed, base units e3. */
    qtyE3: integer('qty_e3').notNull(),
    /** Signed USD cents moved in or out of inventory value. */
    costUsd: integer().notNull(),
    docDate: integer().notNull(),
  },
  (t) => [
    index('stock_movements_item_idx').on(t.itemId, t.warehouseId),
    index('stock_movements_doc_idx').on(t.documentId),
    index('stock_movements_date_idx').on(t.docDate),
  ],
);

/* ---------------- Books ---------------- */

export const journalEntries = sqliteTable(
  'journal_entries',
  {
    ...synced(),
    documentId: text(),
    entryDate: integer().notNull(),
    rateE4: integer('rate_e4').notNull(),
    memo: text(),
  },
  (t) => [index('journal_entries_doc_idx').on(t.documentId), index('journal_entries_date_idx').on(t.entryDate)],
);

export const journalLines = sqliteTable(
  'journal_lines',
  {
    ...synced(),
    entryId: text().notNull(),
    lineNo: integer().notNull(),
    accountId: text().notNull(),
    partyId: text(),
    cashBoxId: text(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    amount: integer().notNull(),
    rateE4: integer('rate_e4').notNull(),
    usd: integer().notNull(),
    entryDate: integer().notNull(),
    memo: text(),
  },
  (t) => [
    index('journal_lines_entry_idx').on(t.entryId),
    index('journal_lines_account_idx').on(t.accountId, t.entryDate),
    index('journal_lines_party_idx').on(t.partyId),
  ],
);

/* ---------------- Operations ---------------- */

export const shifts = sqliteTable(
  'shifts',
  {
    ...synced(),
    deviceId: text().notNull(),
    userId: text().notNull(),
    openedAt: integer().notNull(),
    closedAt: integer(),
    closedBy: text(),
    status: text().notNull().$type<'open' | 'closed'>(),
    rateConfirmedE4: integer('rate_confirmed_e4'),
  },
  (t) => [index('shifts_device_idx').on(t.deviceId, t.status)],
);

export const cashCounts = sqliteTable(
  'cash_counts',
  {
    ...synced(),
    shiftId: text().notNull(),
    kind: text().notNull().$type<'open' | 'close'>(),
    cashBoxId: text().notNull(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    counted: integer().notNull(),
    expected: integer().notNull(),
    variance: integer().notNull(),
  },
  (t) => [index('cash_counts_shift_idx').on(t.shiftId)],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    ...synced(),
    at: integer().notNull(),
    userId: text(),
    approvedBy: text(),
    action: text().notNull(),
    entity: text(),
    entityId: text(),
    details: json<Record<string, unknown>>(),
  },
  (t) => [index('audit_log_at_idx').on(t.at), index('audit_log_action_idx').on(t.action)],
);

export const syncConflicts = sqliteTable('sync_conflicts', {
  ...synced(),
  kind: text().notNull(),
  entity: text().notNull(),
  entityId: text().notNull(),
  otherEntityId: text(),
  details: json<Record<string, unknown>>(),
  resolvedAt: integer(),
  resolvedBy: text(),
  resolution: text(),
});

/* ---------------- Local-only (not synced) ---------------- */

/** Every change to a synced table, in local order, waiting to be pushed. */
export const outbox = sqliteTable(
  'outbox',
  {
    seq: integer().primaryKey({ autoIncrement: true }),
    changeId: text().notNull(),
    entity: text().notNull(),
    entityId: text().notNull(),
    op: text().notNull().$type<'insert' | 'update' | 'delete'>(),
    payload: json<Record<string, unknown>>().notNull(),
    deviceTime: integer().notNull(),
    pushedAt: integer(),
    /** Server order assigned on push. Kept until the pull cursor passes it (protects newer local fields). */
    serverSeq: integer(),
  },
  (t) => [
    uniqueIndex('outbox_change_idx').on(t.changeId),
    index('outbox_pending_idx').on(t.pushedAt),
    index('outbox_entity_idx').on(t.entity, t.entityId),
  ],
);

/**
 * Drafts and parked invoices. Local only: a draft is editable, so it lives here as
 * JSON until it is posted. Posting writes insert-only rows to `documents` and friends.
 */
export const drafts = sqliteTable(
  'drafts',
  {
    id: text().primaryKey(),
    type: text().notNull(),
    userId: text().notNull(),
    label: text(),
    data: json<Record<string, unknown>>().notNull(),
    createdAt: integer().notNull(),
    updatedAt: integer().notNull(),
  },
  (t) => [index('drafts_type_idx').on(t.type)],
);

/** Small key/value store: sync cursor, last server time, schema info, device identity. */
export const localState = sqliteTable('local_state', {
  key: text().primaryKey(),
  value: json<unknown>().notNull(),
  updatedAt: integer().notNull(),
});

/** Gapless per-device document counters. */
export const docCounters = sqliteTable(
  'doc_counters',
  {
    deviceCode: text().notNull(),
    type: text().notNull(),
    year: integer().notNull(),
    next: integer().notNull(),
  },
  (t) => [uniqueIndex('doc_counters_key').on(t.deviceCode, t.type, t.year)],
);

/** Derived weighted-average cost state per item and warehouse (rebuildable from stock_movements). */
export const itemCostState = sqliteTable(
  'item_cost_state',
  {
    itemId: text().notNull(),
    qtyE3: integer('qty_e3').notNull(),
    valueUsd: integer().notNull(),
    lastUnitCostE4: integer('last_unit_cost_e4').notNull(),
    updatedAt: integer().notNull(),
  },
  (t) => [uniqueIndex('item_cost_state_item').on(t.itemId)],
);

export const backupsLog = sqliteTable('backups_log', {
  id: text().primaryKey(),
  at: integer().notNull(),
  kind: text().notNull().$type<'auto' | 'manual' | 'pre-migration' | 'shift-close' | 'pre-restore'>(),
  path: text().notNull(),
  sizeBytes: integer().notNull(),
  sha256: text().notNull(),
  ok: bool().notNull(),
  error: text(),
});

/** Every synced table, keyed by entity name used in change records. */
export const SYNCED_TABLES = {
  branches,
  warehouses,
  devices,
  accounts,
  cash_boxes: cashBoxes,
  settings,
  roles,
  users,
  parties,
  categories,
  items,
  item_units: itemUnits,
  barcodes,
  price_levels: priceLevels,
  prices,
  exchange_rates: exchangeRates,
  documents,
  document_lines: documentLines,
  document_payments: documentPayments,
  stock_movements: stockMovements,
  journal_entries: journalEntries,
  journal_lines: journalLines,
  shifts,
  cash_counts: cashCounts,
  audit_log: auditLog,
  sync_conflicts: syncConflicts,
} as const;
