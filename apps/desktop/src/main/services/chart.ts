/** Default chart of accounts (Arabic and English), seeded with deterministic ids. */
import type { AccountRole } from '@azizpos/core';

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface ChartAccount {
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly type: AccountType;
  readonly parent: string | null;
  readonly role?: AccountRole;
  readonly currency?: 'USD' | 'SYP';
  readonly isGroup?: boolean;
}

export const DEFAULT_CHART: readonly ChartAccount[] = [
  { code: '1', nameAr: 'الأصول', nameEn: 'Assets', type: 'asset', parent: null, isGroup: true },
  { code: '11', nameAr: 'الصناديق', nameEn: 'Cash', type: 'asset', parent: '1', isGroup: true },
  { code: '1101', nameAr: 'الخزنة الرئيسية - دولار', nameEn: 'Main safe - USD', type: 'asset', parent: '11', role: 'cash', currency: 'USD' },
  { code: '1102', nameAr: 'الخزنة الرئيسية - ليرة', nameEn: 'Main safe - SYP', type: 'asset', parent: '11', role: 'cash', currency: 'SYP' },
  { code: '12', nameAr: 'الذمم المدينة', nameEn: 'Receivables', type: 'asset', parent: '1', isGroup: true },
  { code: '1201', nameAr: 'ذمم العملاء', nameEn: 'Customer receivables', type: 'asset', parent: '12', role: 'receivable' },
  { code: '13', nameAr: 'المخزون', nameEn: 'Inventory', type: 'asset', parent: '1', isGroup: true },
  { code: '1301', nameAr: 'مخزون البضاعة', nameEn: 'Merchandise inventory', type: 'asset', parent: '13', role: 'inventory' },

  { code: '2', nameAr: 'الالتزامات', nameEn: 'Liabilities', type: 'liability', parent: null, isGroup: true },
  { code: '2101', nameAr: 'ذمم الموردين', nameEn: 'Supplier payables', type: 'liability', parent: '2', role: 'payable' },
  { code: '2201', nameAr: 'ضرائب مستحقة', nameEn: 'Tax payable', type: 'liability', parent: '2', role: 'tax_payable' },

  { code: '3', nameAr: 'حقوق الملكية', nameEn: 'Equity', type: 'equity', parent: null, isGroup: true },
  { code: '3101', nameAr: 'رأس المال', nameEn: 'Capital', type: 'equity', parent: '3', role: 'capital' },
  { code: '3201', nameAr: 'أرصدة افتتاحية', nameEn: 'Opening balances', type: 'equity', parent: '3', role: 'opening_balance' },
  { code: '3301', nameAr: 'أرباح مدورة', nameEn: 'Retained earnings', type: 'equity', parent: '3', role: 'retained_earnings' },

  { code: '4', nameAr: 'الإيرادات', nameEn: 'Income', type: 'income', parent: null, isGroup: true },
  { code: '4101', nameAr: 'المبيعات', nameEn: 'Sales', type: 'income', parent: '4', role: 'sales' },
  { code: '4102', nameAr: 'مردودات المبيعات', nameEn: 'Sales returns', type: 'income', parent: '4', role: 'sales_returns' },
  { code: '4201', nameAr: 'حسومات مكتسبة', nameEn: 'Discounts received', type: 'income', parent: '4', role: 'discount_received' },
  { code: '4301', nameAr: 'فروقات أسعار الصرف', nameEn: 'Exchange differences', type: 'income', parent: '4', role: 'exchange_differences' },
  { code: '4302', nameAr: 'فروقات التقريب', nameEn: 'Rounding differences', type: 'income', parent: '4', role: 'rounding_differences' },

  { code: '5', nameAr: 'المصاريف', nameEn: 'Expenses', type: 'expense', parent: null, isGroup: true },
  { code: '5101', nameAr: 'تكلفة البضاعة المباعة', nameEn: 'Cost of goods sold', type: 'expense', parent: '5', role: 'cogs' },
  { code: '5201', nameAr: 'حسومات ممنوحة', nameEn: 'Discounts given', type: 'expense', parent: '5', role: 'discount_given' },
  { code: '5301', nameAr: 'تسويات المخزون', nameEn: 'Stock adjustments', type: 'expense', parent: '5', role: 'stock_adjustment' },
  { code: '5302', nameAr: 'عجز وزيادة الصناديق', nameEn: 'Cash over / short', type: 'expense', parent: '5', role: 'cash_over_short' },
  { code: '54', nameAr: 'مصاريف تشغيلية', nameEn: 'Operating expenses', type: 'expense', parent: '5', isGroup: true },
  { code: '5401', nameAr: 'مصاريف عامة', nameEn: 'General expenses', type: 'expense', parent: '54', role: 'expense' },
  { code: '5402', nameAr: 'إيجار', nameEn: 'Rent', type: 'expense', parent: '54' },
  { code: '5403', nameAr: 'رواتب وأجور', nameEn: 'Salaries and wages', type: 'expense', parent: '54' },
  { code: '5404', nameAr: 'كهرباء ومولدة', nameEn: 'Electricity and generator', type: 'expense', parent: '54' },
  { code: '5405', nameAr: 'نقل', nameEn: 'Transport', type: 'expense', parent: '54' },
  { code: '5406', nameAr: 'اتصالات وإنترنت', nameEn: 'Phone and internet', type: 'expense', parent: '54' },
  { code: '5499', nameAr: 'مصاريف أخرى', nameEn: 'Other expenses', type: 'expense', parent: '54' },
];
