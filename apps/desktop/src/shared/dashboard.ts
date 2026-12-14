/** The owner's Home screen ("Today"), as `dashboard.today` returns it. Amounts are USD cents unless named. */
export interface Dashboard {
  /** "YYYY-MM-DD" of today on this till. */
  readonly day: string;
  readonly today: {
    /** Sales less returns, in USD (the books' currency). */
    readonly salesUsd: number;
    readonly invoices: number;
    readonly returns: number;
    /** Sales today / invoices today, rounded half-up; null with no invoices. */
    readonly averageUsd: number | null;
    /** Left on customers' accounts by today's invoices. */
    readonly creditUsd: number;
    /** Only for users who may see cost. */
    readonly profitUsd: number | null;
    readonly marginBps: number | null;
  };
  /** The last 14 days, oldest first, every day present (zero when nothing was sold). */
  readonly days: readonly { readonly day: string; readonly salesUsd: number }[];
  /** Cash boxes with their balance; empty for users who do not handle money. */
  readonly cashBoxes: readonly { readonly id: string; readonly nameAr: string; readonly nameEn: string; readonly currency: 'USD' | 'SYP'; readonly amount: number }[];
  readonly attention: {
    readonly lowStock: number;
    readonly negativeStock: number;
    /** Batches with stock expiring within 30 days, and already expired. */
    readonly expiringSoon: number;
    readonly expired: number;
    /** What customers owe, per currency, and how much of it is older than 60 days. */
    readonly receivables: { readonly USD: number; readonly SYP: number };
    readonly overdue: { readonly USD: number; readonly SYP: number };
    readonly customersOwing: number;
    /** Time of the last successful backup; null if there never was one. */
    readonly lastBackupAt: number | null;
  };
  /** The items most below their minimum (up to 5). */
  readonly lowStockItems: readonly { readonly code: string; readonly label: string; readonly qty: number; readonly minQty: number }[];
}
