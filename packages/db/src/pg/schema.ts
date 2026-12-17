/**
 * Postgres schema (cloud): the relational mirror of every synced table, plus
 * cloud-only tables (change log, device credentials, enrolment codes, dashboard auth).
 *
 * The synced part MUST match ../sqlite/schema.ts column for column; see parity.test.ts.
 * Integers are bigint (number mode: all values stay within 2^53), booleans are boolean,
 * JSON is jsonb.
 */
import type { DocumentType } from '../constants';
import { bigint, bigserial, boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const synced = () => ({
  id: text().primaryKey(),
  branchId: text().notNull(),
  createdAt: bigint({ mode: 'number' }).notNull(),
  createdBy: text(),
  originDeviceId: text().notNull(),
  updatedAt: bigint({ mode: 'number' }).notNull(),
  deletedAt: bigint({ mode: 'number' }),
  serverSeq: bigint({ mode: 'number' }),
});

const bool = () => boolean();
const json = <T>() => jsonb().$type<T>();

/* ---------------- Organisation ---------------- */

export const branches = pgTable('branches', {
  ...synced(),
  code: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
});

export const warehouses = pgTable('warehouses', {
  ...synced(),
  code: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  isDefault: bool().notNull().default(false),
  active: bool().notNull().default(true),
});

export const devices = pgTable('devices', {
  ...synced(),
  code: text().notNull(),
  name: text().notNull(),
  defaultWarehouseId: text(),
  active: bool().notNull().default(true),
});

export const accounts = pgTable(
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

export const cashBoxes = pgTable('cash_boxes', {
  ...synced(),
  deviceId: text(),
  kind: text().notNull().$type<'till' | 'safe'>(),
  currency: text().notNull().$type<'USD' | 'SYP'>(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  accountId: text().notNull(),
  active: bool().notNull().default(true),
});

export const settings = pgTable(
  'settings',
  {
    ...synced(),
    key: text().notNull(),
    value: json<unknown>().notNull(),
  },
  (t) => [index('settings_key_idx').on(t.key)],
);

/* ---------------- People ---------------- */

export const roles = pgTable('roles', {
  ...synced(),
  key: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  isSystem: bool().notNull().default(false),
  permissions: json<string[]>().notNull(),
  maxDiscountBps: bigint({ mode: 'number' }).notNull().default(0),
});

export const users = pgTable(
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

export const parties = pgTable(
  'parties',
  {
    ...synced(),
    code: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text(),
    kind: text().notNull().$type<'customer' | 'supplier' | 'both'>(),
    phone: text(),
    address: text(),
    creditLimitUsd: bigint({ mode: 'number' }),
    defaultPriceLevelId: text(),
    defaultCurrency: text().$type<'USD' | 'SYP'>(),
    notes: text(),
    active: bool().notNull().default(true),
  },
  (t) => [index('parties_code_idx').on(t.code)],
);

/* ---------------- Catalog ---------------- */

export const categories = pgTable('categories', {
  ...synced(),
  parentId: text(),
  nameAr: text().notNull(),
  nameEn: text(),
  /** Number in front of the codes of new items in this category ("3" -> 3-0001). Null until first needed (DECISIONS T69). */
  code: text(),
  sort: bigint({ mode: 'number' }).notNull().default(0),
});

export const items = pgTable(
  'items',
  {
    ...synced(),
    code: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text(),
    categoryId: text(),
    taxBps: bigint({ mode: 'number' }).notNull().default(0),
    minQtyE3: bigint('min_qty_e3', { mode: 'number' }),
    maxQtyE3: bigint('max_qty_e3', { mode: 'number' }),
    active: bool().notNull().default(true),
    trackBatches: bool().notNull().default(false),
    trackSerials: bool().notNull().default(false),
    notes: text(),
  },
  (t) => [index('items_code_idx').on(t.code), index('items_category_idx').on(t.categoryId)],
);

export const itemUnits = pgTable(
  'item_units',
  {
    ...synced(),
    itemId: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text(),
    /** Base units per one of this unit, e3. Base unit = 1000. A dozen = 12000. */
    factorE3: bigint('factor_e3', { mode: 'number' }).notNull(),
    isBase: bool().notNull().default(false),
    sort: bigint({ mode: 'number' }).notNull().default(0),
  },
  (t) => [index('item_units_item_idx').on(t.itemId)],
);

export const barcodes = pgTable(
  'barcodes',
  {
    ...synced(),
    itemId: text().notNull(),
    unitId: text().notNull(),
    barcode: text().notNull(),
  },
  (t) => [index('barcodes_barcode_idx').on(t.barcode), index('barcodes_item_idx').on(t.itemId)],
);

export const priceLevels = pgTable('price_levels', {
  ...synced(),
  code: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  sort: bigint({ mode: 'number' }).notNull().default(0),
});

export const prices = pgTable(
  'prices',
  {
    ...synced(),
    itemId: text().notNull(),
    unitId: text().notNull(),
    priceLevelId: text().notNull(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    priceE4: bigint('price_e4', { mode: 'number' }).notNull(),
  },
  (t) => [index('prices_item_idx').on(t.itemId, t.unitId, t.priceLevelId)],
);

/* ---------------- Rates ---------------- */

export const exchangeRates = pgTable(
  'exchange_rates',
  {
    ...synced(),
    kind: text().notNull().$type<'single' | 'buy' | 'sell'>(),
    rateE4: bigint('rate_e4', { mode: 'number' }).notNull(),
    effectiveAt: bigint({ mode: 'number' }).notNull(),
    setBy: text().notNull(),
    note: text(),
  },
  (t) => [index('exchange_rates_effective_idx').on(t.kind, t.effectiveAt)],
);

/* ---------------- Documents ---------------- */

export { DOCUMENT_TYPES, type DocumentType } from '../constants';

export const documents = pgTable(
  'documents',
  {
    ...synced(),
    deviceId: text().notNull(),
    type: text().notNull().$type<DocumentType>(),
    status: text().notNull().$type<'draft' | 'posted'>(),
    number: text(),
    docDate: bigint({ mode: 'number' }).notNull(),
    postedAt: bigint({ mode: 'number' }),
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
    rateE4: bigint('rate_e4', { mode: 'number' }).notNull(),
    gross: bigint({ mode: 'number' }).notNull().default(0),
    lineDiscounts: bigint({ mode: 'number' }).notNull().default(0),
    invoiceDiscount: bigint({ mode: 'number' }).notNull().default(0),
    net: bigint({ mode: 'number' }).notNull().default(0),
    tax: bigint({ mode: 'number' }).notNull().default(0),
    roundingAdjustment: bigint({ mode: 'number' }).notNull().default(0),
    total: bigint({ mode: 'number' }).notNull().default(0),
    totalUsd: bigint({ mode: 'number' }).notNull().default(0),
    settlementRounding: bigint({ mode: 'number' }).notNull().default(0),
    settlementRoundingUsd: bigint({ mode: 'number' }).notNull().default(0),
    debtCurrency: text().$type<'USD' | 'SYP'>(),
    debtAmount: bigint({ mode: 'number' }).notNull().default(0),
    debtUsd: bigint({ mode: 'number' }).notNull().default(0),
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

export const documentLines = pgTable(
  'document_lines',
  {
    ...synced(),
    documentId: text().notNull(),
    lineNo: bigint({ mode: 'number' }).notNull(),
    itemId: text(),
    unitId: text(),
    qtyE3: bigint('qty_e3', { mode: 'number' }).notNull().default(0),
    factorE3: bigint('factor_e3', { mode: 'number' }).notNull().default(1000),
    baseQtyE3: bigint('base_qty_e3', { mode: 'number' }).notNull().default(0),
    priceCurrency: text().$type<'USD' | 'SYP'>(),
    originalPriceE4: bigint('original_price_e4', { mode: 'number' }),
    unitPriceE4: bigint('unit_price_e4', { mode: 'number' }).notNull().default(0),
    discountKind: text().$type<'percent' | 'amount'>(),
    discountValue: bigint({ mode: 'number' }),
    lineDiscount: bigint({ mode: 'number' }).notNull().default(0),
    invoiceDiscountShare: bigint({ mode: 'number' }).notNull().default(0),
    net: bigint({ mode: 'number' }).notNull().default(0),
    taxBps: bigint({ mode: 'number' }).notNull().default(0),
    tax: bigint({ mode: 'number' }).notNull().default(0),
    costUsd: bigint({ mode: 'number' }).notNull().default(0),
    accountId: text(),
    partyId: text(),
    currency: text().$type<'USD' | 'SYP'>(),
    amount: bigint({ mode: 'number' }).notNull().default(0),
    systemQtyE3: bigint('system_qty_e3', { mode: 'number' }),
    countedQtyE3: bigint('counted_qty_e3', { mode: 'number' }),
    originalLineId: text(),
    batchNo: text(),
    expiryDate: bigint({ mode: 'number' }),
    serialNo: text(),
    notes: text(),
  },
  (t) => [index('document_lines_doc_idx').on(t.documentId), index('document_lines_item_idx').on(t.itemId)],
);

export const documentPayments = pgTable(
  'document_payments',
  {
    ...synced(),
    documentId: text().notNull(),
    kind: text().notNull().$type<'tender' | 'change'>(),
    cashBoxId: text().notNull(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    amount: bigint({ mode: 'number' }).notNull(),
    rateE4: bigint('rate_e4', { mode: 'number' }).notNull(),
    usd: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [index('document_payments_doc_idx').on(t.documentId)],
);

/* ---------------- Stock ---------------- */

export const stockMovements = pgTable(
  'stock_movements',
  {
    ...synced(),
    documentId: text().notNull(),
    lineId: text(),
    itemId: text().notNull(),
    warehouseId: text().notNull(),
    /** Signed, base units e3. */
    qtyE3: bigint('qty_e3', { mode: 'number' }).notNull(),
    /** Signed USD cents moved in or out of inventory value. */
    costUsd: bigint({ mode: 'number' }).notNull(),
    docDate: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [
    index('stock_movements_item_idx').on(t.itemId, t.warehouseId),
    index('stock_movements_doc_idx').on(t.documentId),
    index('stock_movements_date_idx').on(t.docDate),
  ],
);

/* ---------------- Books ---------------- */

export const journalEntries = pgTable(
  'journal_entries',
  {
    ...synced(),
    documentId: text(),
    entryDate: bigint({ mode: 'number' }).notNull(),
    rateE4: bigint('rate_e4', { mode: 'number' }).notNull(),
    memo: text(),
  },
  (t) => [index('journal_entries_doc_idx').on(t.documentId), index('journal_entries_date_idx').on(t.entryDate)],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    ...synced(),
    entryId: text().notNull(),
    lineNo: bigint({ mode: 'number' }).notNull(),
    accountId: text().notNull(),
    partyId: text(),
    cashBoxId: text(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    amount: bigint({ mode: 'number' }).notNull(),
    rateE4: bigint('rate_e4', { mode: 'number' }).notNull(),
    usd: bigint({ mode: 'number' }).notNull(),
    entryDate: bigint({ mode: 'number' }).notNull(),
    memo: text(),
  },
  (t) => [
    index('journal_lines_entry_idx').on(t.entryId),
    index('journal_lines_account_idx').on(t.accountId, t.entryDate),
    index('journal_lines_party_idx').on(t.partyId),
  ],
);

/* ---------------- Operations ---------------- */

export const shifts = pgTable(
  'shifts',
  {
    ...synced(),
    deviceId: text().notNull(),
    userId: text().notNull(),
    openedAt: bigint({ mode: 'number' }).notNull(),
    closedAt: bigint({ mode: 'number' }),
    closedBy: text(),
    status: text().notNull().$type<'open' | 'closed'>(),
    rateConfirmedE4: bigint('rate_confirmed_e4', { mode: 'number' }),
  },
  (t) => [index('shifts_device_idx').on(t.deviceId, t.status)],
);

export const cashCounts = pgTable(
  'cash_counts',
  {
    ...synced(),
    shiftId: text().notNull(),
    kind: text().notNull().$type<'open' | 'close'>(),
    cashBoxId: text().notNull(),
    currency: text().notNull().$type<'USD' | 'SYP'>(),
    counted: bigint({ mode: 'number' }).notNull(),
    expected: bigint({ mode: 'number' }).notNull(),
    variance: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [index('cash_counts_shift_idx').on(t.shiftId)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    ...synced(),
    at: bigint({ mode: 'number' }).notNull(),
    userId: text(),
    approvedBy: text(),
    action: text().notNull(),
    entity: text(),
    entityId: text(),
    details: json<Record<string, unknown>>(),
  },
  (t) => [index('audit_log_at_idx').on(t.at), index('audit_log_action_idx').on(t.action)],
);

export const syncConflicts = pgTable('sync_conflicts', {
  ...synced(),
  kind: text().notNull(),
  entity: text().notNull(),
  entityId: text().notNull(),
  otherEntityId: text(),
  details: json<Record<string, unknown>>(),
  resolvedAt: bigint({ mode: 'number' }),
  resolvedBy: text(),
  resolution: text(),
});

/* ---------------- Cloud-only ---------------- */

/**
 * Append-only log of every accepted change, in server order. `serverSeq` order equals
 * commit order because pushes hold a transaction-scoped advisory lock.
 */
export const changeLog = pgTable(
  'change_log',
  {
    serverSeq: bigserial({ mode: 'number' }).primaryKey(),
    changeId: text().notNull(),
    deviceId: text().notNull(),
    localSeq: bigint({ mode: 'number' }).notNull(),
    entity: text().notNull(),
    entityId: text().notNull(),
    op: text().notNull().$type<'insert' | 'update' | 'delete'>(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    deviceTime: bigint({ mode: 'number' }).notNull(),
    receivedAt: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('change_log_change_idx').on(t.changeId),
    uniqueIndex('change_log_device_seq_idx').on(t.deviceId, t.localSeq),
    index('change_log_entity_idx').on(t.entity, t.entityId),
  ],
);

/** Device credentials. Only a hash of the token is stored. */
export const deviceCredentials = pgTable(
  'device_credentials',
  {
    deviceId: text().primaryKey(),
    branchId: text().notNull(),
    name: text().notNull(),
    code: text().notNull(),
    tokenHash: text().notNull(),
    createdAt: bigint({ mode: 'number' }).notNull(),
    revokedAt: bigint({ mode: 'number' }),
    lastSeenAt: bigint({ mode: 'number' }),
    lastPushAt: bigint({ mode: 'number' }),
    lastPullAt: bigint({ mode: 'number' }),
    lastAckedLocalSeq: bigint({ mode: 'number' }).notNull().default(0),
    pendingReported: bigint({ mode: 'number' }).notNull().default(0),
    appVersion: text(),
  },
  (t) => [uniqueIndex('device_credentials_token_idx').on(t.tokenHash)],
);

/** One-time enrolment codes created in the dashboard. Only a hash is stored. */
export const enrolmentCodes = pgTable('enrolment_codes', {
  codeHash: text().primaryKey(),
  branchId: text().notNull(),
  deviceName: text().notNull(),
  createdBy: text().notNull(),
  createdAt: bigint({ mode: 'number' }).notNull(),
  expiresAt: bigint({ mode: 'number' }).notNull(),
  usedAt: bigint({ mode: 'number' }),
  deviceId: text(),
});

/** Fixed-window rate limiting for login and sync endpoints. */
export const rateLimits = pgTable('rate_limits', {
  key: text().primaryKey(),
  windowStart: bigint({ mode: 'number' }).notNull(),
  count: bigint({ mode: 'number' }).notNull(),
});

/* Dashboard authentication (Better Auth core schema, Drizzle adapter). */
export const authUser = pgTable('auth_user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  role: text().notNull().default('owner'),
  /** Login name (Better Auth username plugin), stored lower-case; null for e-mail-only logins (DECISIONS T74). */
  username: text().unique(),
  displayUsername: text(),
  /** Dashboard areas a manager may open (`stock`, `sales`, `costs`, `debts`); owners have all (DECISIONS T76). */
  permissions: jsonb().$type<string[]>().notNull().default([]),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});

export const authSession = pgTable('auth_session', {
  id: text().primaryKey(),
  expiresAt: timestamp().notNull(),
  token: text().notNull().unique(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
  ipAddress: text(),
  userAgent: text(),
  userId: text()
    .notNull()
    .references(() => authUser.id, { onDelete: 'cascade' }),
});

export const authAccount = pgTable('auth_account', {
  id: text().primaryKey(),
  accountId: text().notNull(),
  providerId: text().notNull(),
  userId: text()
    .notNull()
    .references(() => authUser.id, { onDelete: 'cascade' }),
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: timestamp(),
  refreshTokenExpiresAt: timestamp(),
  scope: text(),
  password: text(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});

export const authVerification = pgTable('auth_verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp().notNull(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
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
