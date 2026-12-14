/**
 * The owner's Home screen ("Today"). Read-only, and built from the reports and services that
 * already exist, so every number here is the one the matching report shows.
 */
import { divRound } from '@azizpos/core';
import type { Dashboard } from '../../shared/dashboard';
import type { AppContext } from './context';
import { runReport } from './reports';
import { listCashBoxes } from './vouchers';
import { backupHistory } from './backup';

const DAY = 86_400_000;
const CHART_DAYS = 14;
const EXPIRY_SOON_DAYS = 30;
const OVERDUE_KEYS = ['b60', 'b90'] as const;

/** Local midnight of the day holding `t`. */
function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "YYYY-MM-DD" of the local day holding `t`: the form `sales_by_day` groups by. */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dashboard(ctx: AppContext): Dashboard {
  ctx.require('reports.view');
  const now = ctx.now();
  const todayFrom = startOfDay(now);
  // Noon keeps the day arithmetic right across a daylight-saving change.
  const todayTo = startOfDay(todayFrom + DAY + DAY / 2) - 1;
  const chartFrom = startOfDay(todayFrom - (CHART_DAYS - 1) * DAY + DAY / 2);

  const byDay = runReport(ctx, { id: 'sales_by_day', from: chartFrom, to: todayTo });
  const salesOf = new Map(byDay.rows.map((r) => [String(r.label), { sales: Number(r.sales) || 0, credit: Number(r.credit) || 0 }]));
  const days = Array.from({ length: CHART_DAYS }, (_, i) => {
    const day = dayKey(chartFrom + i * DAY + DAY / 2);
    return { day, salesUsd: salesOf.get(day)?.sales ?? 0 };
  });
  const today = salesOf.get(dayKey(now)) ?? { sales: 0, credit: 0 };

  const counts = ctx.sqlite
    .prepare(`SELECT type, COUNT(*) AS n FROM documents WHERE type IN ('sales_invoice','sales_return') AND doc_date BETWEEN ? AND ? GROUP BY type`)
    .all(todayFrom, todayTo) as { type: string; n: number }[];
  const invoices = counts.find((c) => c.type === 'sales_invoice')?.n ?? 0;
  const returns = counts.find((c) => c.type === 'sales_return')?.n ?? 0;

  let profitUsd: number | null = null;
  let marginBps: number | null = null;
  if (ctx.can('cost.view')) {
    const p = runReport(ctx, { id: 'profit_by_item', from: todayFrom, to: todayTo }).totals ?? {};
    profitUsd = p.profit ?? 0;
    marginBps = p.sales ? Number(divRound(BigInt(profitUsd) * 10_000n, BigInt(p.sales), 'down')) : null;
  }

  const low = runReport(ctx, { id: 'low_stock' }).rows;
  const negative = runReport(ctx, { id: 'negative_stock' }).rows;
  const batches = runReport(ctx, { id: 'batch_stock' }).rows.filter((r) => typeof r.daysLeft === 'number' && r.daysLeft <= EXPIRY_SOON_DAYS);
  const ageing = runReport(ctx, { id: 'receivables_ageing' }).rows;
  const perCurrency = (pick: (r: Record<string, unknown>) => number) => ({
    USD: ageing.filter((r) => r.currency === 'USD').reduce((a, r) => a + pick(r), 0),
    SYP: ageing.filter((r) => r.currency === 'SYP').reduce((a, r) => a + pick(r), 0),
  });

  const handlesMoney = ctx.can('voucher.post') || ctx.can('reports.financial');
  const lastBackup = backupHistory(ctx, 20).find((b) => b.ok);

  return {
    day: dayKey(now),
    today: {
      salesUsd: today.sales,
      invoices,
      returns,
      averageUsd: invoices > 0 ? Number(divRound(BigInt(today.sales), BigInt(invoices))) : null,
      creditUsd: today.credit,
      profitUsd,
      marginBps,
    },
    days,
    cashBoxes: handlesMoney ? listCashBoxes(ctx).filter((b) => b.active).map((b) => ({ id: b.id, nameAr: b.nameAr, nameEn: b.nameEn, currency: b.currency, amount: b.balance.amount })) : [],
    attention: {
      lowStock: low.length,
      negativeStock: negative.length,
      expiringSoon: batches.filter((r) => Number(r.daysLeft) >= 0).length,
      expired: batches.filter((r) => Number(r.daysLeft) < 0).length,
      receivables: perCurrency((r) => Number(r.balance) || 0),
      overdue: perCurrency((r) => OVERDUE_KEYS.reduce((a, k) => a + (Number(r[k]) || 0), 0)),
      customersOwing: new Set(ageing.map((r) => String(r.label))).size,
      lastBackupAt: lastBackup?.at ?? null,
    },
    lowStockItems: low
      .map((r) => ({ code: String(r.code), label: String(r.label), qty: Number(r.qty), minQty: Number(r.minQty) }))
      .sort((a, b) => b.minQty - b.qty - (a.minQty - a.qty))
      .slice(0, 5),
  };
}
