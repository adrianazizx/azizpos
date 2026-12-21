export const DOCUMENT_TYPES = [
  'sales_invoice',
  'sales_return',
  'purchase_invoice',
  'purchase_return',
  'stock_transfer',
  'stock_adjustment',
  'stocktake',
  'opening_stock',
  'receipt_voucher',
  'payment_voucher',
  'expense_voucher',
  'cash_transfer',
  'currency_exchange',
  'journal_voucher',
  'opening_balances',
  'revaluation',
  'year_end_closing',
  'shift_variance',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * Entities whose rows are never updated or deleted once written (spec §12).
 * Both reducers reject updates and deletes to them.
 */
export const INSERT_ONLY_ENTITIES = [
  'documents',
  'document_lines',
  'document_payments',
  'stock_movements',
  'journal_entries',
  'journal_lines',
  'exchange_rates',
  'audit_log',
  'cash_counts',
] as const;

/**
 * Id of the shop's main branch: `seedId('branch:main')` on the till (uuid v5 in the seed
 * namespace, apps/desktop/src/main/services/ids.ts; a desktop test checks they agree).
 * Kept as a literal so the cloud can bind enrolment codes to it without the uuid package.
 */
export const MAIN_BRANCH_ID = 'e49e6d69-f80e-5863-ade0-1258869e2f66';

/**
 * Id of the seeded retail price level, `seedId('price_level:retail')` on the till: the default
 * of the `sales.defaultPriceLevelId` setting, which the cloud's price-check page falls back to
 * when the setting was never saved (DECISIONS T79; the same desktop test checks it).
 */
export const RETAIL_PRICE_LEVEL_ID = 'bf720d0c-46fa-5d09-89b4-41bf909b16d5';
