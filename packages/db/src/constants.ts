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
