/**
 * What an item costs (DECISIONS T51): last purchase cost beside the average, purchase
 * history, the margin booked on each sale, and live margin hints while pricing.
 * Everything here is shown only with the `cost.view` permission.
 */
import type { KeyboardEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { convertUnit, unitCost, unitMargin, type UnitAmount } from '@azizpos/core';
import type { CostSummary, ItemCostDetail } from '../../../shared/costs';
import { useApp } from '../state';
import { bps, date as fmtDate, money, qty as fmtQty, unitPrice } from '../lib/format';
import { Badge, Dialog, Empty, Stat } from './ui';
import { Icon } from './icons';

/** An amount or percent inside a sentence: kept left to right ("10.00 $") in Arabic text too. */
export const ltr = (s: string) => `\u2066${s}\u2069`;

/** The cost to price from: the last purchase cost; the average when the item was never bought. */
export function pricingCostE4(s: CostSummary | null | undefined): number | null {
  if (!s) return null;
  if (s.last) return s.last.costE4;
  return s.avgCostE4 > 0 ? s.avgCostE4 : null;
}

export type MarginTone = 'bad' | 'low' | 'ok';
export const TONE_TEXT: Record<MarginTone, string> = { bad: 'text-red-600', low: 'text-amber-700', ok: 'text-emerald-700' };

/** Red below cost, amber when the markup is under the shop's alert threshold (D11), else green. */
export const marginTone = (profitE4: number, markupBps: number | null, thresholdBps: number): MarginTone =>
  profitE4 < 0 ? 'bad' : markupBps !== null && markupBps < thresholdBps ? 'low' : 'ok';

/** The shop's margin alert threshold, bps of cost. */
export function useMarginThreshold(): number {
  const { settings } = useApp();
  return Number(settings?.shop['currency.marginThresholdBps'] ?? 1000);
}

/** Profit of a price (any currency) over a base-unit USD cost, for a unit of `factorE3` base units. */
function evaluate(price: UnitAmount, costE4: number, factorE3: number, rateE4: number | null, thresholdBps: number) {
  const priceUsd = price.currency === 'USD' ? price : rateE4 ? convertUnit(price, 'USD', rateE4) : null;
  if (!priceUsd) return null;
  const m = unitMargin(priceUsd, unitCost({ currency: 'USD', e4: costE4 }, factorE3));
  return { ...m, tone: marginTone(m.profit.e4, m.markupBps, thresholdBps) };
}

function useMargin() {
  const { rate } = useApp();
  const threshold = useMarginThreshold();
  return (price: UnitAmount, costE4: number, factorE3 = 1000) => evaluate(price, costE4, factorE3, rate?.rateE4 ?? null, threshold);
}

/** ▲ 100% (cost went up: red) / ▼ 25% (down: green). Nothing when unchanged or unknown. */
export function ChangeBadge({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || value === 0) return null;
  return <Badge tone={value > 0 ? 'red' : 'green'}><span className="num">{value > 0 ? '▲' : '▼'} {bps(Math.abs(value))}</span></Badge>;
}

/** Margin percent of a price over a cost, coloured. */
export function MarginCell({ price, costE4, factorE3 }: { price: UnitAmount | null; costE4: number | null; factorE3?: number }) {
  const margin = useMargin();
  if (!price || costE4 === null || price.e4 === 0) return <span className="text-ink-300">—</span>;
  const m = margin(price, costE4, factorE3);
  if (!m || m.marginBps === null) return <span className="text-ink-300">—</span>;
  return <span className={`num font-semibold ${TONE_TEXT[m.tone]}`}>{bps(m.marginBps)}</span>;
}

/** "ربح 7.50 $ · 42.86%" under a price input: profit of that price over the cost of that unit. */
export function MarginHint({ price, costE4, factorE3 }: { price: UnitAmount | null; costE4: number | null; factorE3: number }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const margin = useMargin();
  if (!price || costE4 === null || price.e4 === 0) return null;
  const m = margin(price, costE4, factorE3);
  if (!m) return null;
  return (
    <div className={`mt-1 text-start text-[11px] font-semibold tabular-nums ${TONE_TEXT[m.tone]}`}>
      {m.tone === 'bad' ? t('costs.belowCost', { amount: ltr(unitPrice('USD', -m.profit.e4, fmt)) }) : t('costs.profitHint', { amount: ltr(unitPrice('USD', m.profit.e4, fmt)), pct: m.marginBps === null ? '—' : ltr(bps(m.marginBps)) })}
    </div>
  );
}

function Tile({ label, value, sub, extra }: { label: string; value: ReactNode; sub?: ReactNode; extra?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-semibold text-ink-500">{label}</div>
      <div className="mt-0.5 flex items-center gap-2">
        <span className="num text-[17px] font-bold text-ink-900">{value}</span>
        {extra}
      </div>
      {sub && <div className="mt-0.5 truncate text-xs text-ink-500">{sub}</div>}
    </div>
  );
}

/** Compact cost summary above the price table: last cost, average, stock value, and the pricing hint. */
export function CostStrip({ s, onDetails }: { s: CostSummary; onDetails?: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const usd = (e4: number) => unitPrice('USD', e4, fmt);
  if (!s.last && s.avgCostE4 === 0 && s.stockQtyE3 === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-ink-200 px-4 py-3 text-xs text-ink-500">
        <Icon name="coins" className="size-4 text-ink-400" />
        {t('costs.noCost')}
      </div>
    );
  }
  const differs = !!s.last && s.stockQtyE3 > 0 && s.last.costE4 !== s.avgCostE4;
  return (
    <div className="rounded-xl border border-ink-150 bg-ink-50/60">
      <div className="grid grid-cols-[1.4fr_1fr_1fr_auto] items-start gap-4 px-4 py-3">
        <Tile
          label={t('costs.lastCost')}
          value={s.last ? usd(s.last.costE4) : '—'}
          extra={<ChangeBadge value={s.changeBps} />}
          sub={s.last ? [s.last.partyName ?? (s.last.type === 'opening_stock' ? t('costs.opening') : null), fmtDate(s.last.date, fmt.lang), s.previous ? t('costs.was', { amount: ltr(usd(s.previous.costE4)) }) : null].filter(Boolean).join(' · ') : t('costs.noPurchase')}
        />
        <Tile label={t('costs.avgCost')} value={usd(s.avgCostE4)} sub={t('costs.onStock', { qty: fmtQty(s.stockQtyE3, fmt) })} />
        <Tile label={t('costs.stockValue')} value={money({ currency: 'USD', minor: s.valueUsd }, fmt)} />
        {onDetails && <button type="button" className="btn btn-ghost btn-sm self-center text-brand-700" onClick={onDetails}>{t('costs.details')}<Icon name="chevronRight" className="size-4" /></button>}
      </div>
      {differs && (
        <div className="flex items-start gap-2 border-t border-ink-150 px-4 py-2.5 text-[13px] text-amber-900">
          <Icon name="info" className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>{t('costs.lastVsAverage', { last: ltr(usd(s.last!.costE4)), avg: ltr(usd(s.avgCostE4)) })}</span>
        </div>
      )}
    </div>
  );
}

/** A table row that opens its document (T68), as rows do on the Invoices screen: click, Enter or Space. */
function useRowLink(onOpen: (documentId: string) => void) {
  const { t } = useTranslation();
  return (documentId: string) => ({
    tabIndex: 0,
    title: t('documents.view.open'),
    onClick: () => onOpen(documentId),
    onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        onOpen(documentId);
      }
    },
  });
}

/** "Cost & purchases" tab: the summary and every purchase of the item with its cost per base unit; a row opens its invoice. */
export function CostTab({ d, baseUnit, onOpen }: { d: ItemCostDetail; baseUnit: string; onOpen: (documentId: string) => void }) {
  const { t } = useTranslation();
  const link = useRowLink(onOpen);
  const { fmt } = useApp();
  const s = d.summary;
  const usd = (e4: number) => unitPrice('USD', e4, fmt);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-3">
        <Stat label={t('costs.lastCost')} icon="truck" tone="brand" value={s.last ? usd(s.last.costE4) : '—'} sub={s.last ? <span className="flex items-center gap-1.5">{fmtDate(s.last.date, fmt.lang)} <ChangeBadge value={s.changeBps} /></span> : t('costs.noPurchase')} />
        <Stat label={t('costs.previousCost')} icon="clock" value={s.previous ? usd(s.previous.costE4) : '—'} sub={s.previous ? fmtDate(s.previous.date, fmt.lang) : undefined} />
        <Stat label={t('costs.avgCost')} icon="coins" value={usd(s.avgCostE4)} sub={t('costs.onStock', { qty: fmtQty(s.stockQtyE3, fmt) })} />
        <Stat label={t('costs.stockValue')} icon="layers" value={money({ currency: 'USD', minor: s.valueUsd }, fmt)} />
      </div>
      <section>
        <h3 className="text-[13px] font-bold text-ink-700">{t('costs.purchaseHistory')}</h3>
        <p className="mt-0.5 mb-3 text-xs text-ink-500">{t('costs.purchaseHistoryHint')}</p>
        <div className="card-flush">
          {d.purchases.length === 0 ? (
            <Empty icon="truck" text={t('costs.noPurchases')} />
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-28">{t('common.date')}</th>
                  <th>{t('costs.document')}</th>
                  <th>{t('costs.supplier')}</th>
                  <th className="w-32 text-end">{t('common.qty')}</th>
                  <th className="w-36 text-end">{t('costs.invoicePrice')}</th>
                  <th className="w-32 text-end">{t('costs.costPer', { unit: baseUnit })}</th>
                  <th className="w-28">{t('costs.change')}</th>
                </tr>
              </thead>
              <tbody>
                {d.purchases.map((p, i) => (
                  <tr key={p.documentId} className={`row-link ${i === 0 ? 'bg-brand-50/40' : ''}`} {...link(p.documentId)}>
                    <td className="text-ink-600">{fmtDate(p.date, fmt.lang)}</td>
                    <td>
                      <span className="num font-semibold text-brand-700">{p.number}</span>
                      {p.type === 'opening_stock' && <span className="ms-2"><Badge>{t('costs.opening')}</Badge></span>}
                      {p.supplierInvoiceNo && <div className="text-xs text-ink-400">{t('costs.supplierNo')} <span className="num">{p.supplierInvoiceNo}</span></div>}
                    </td>
                    <td className="text-ink-700">{p.partyName ?? '—'}</td>
                    <td className="text-end"><span className="num">{fmtQty(p.entered ? p.entered.qtyE3 : p.qtyE3, fmt)}</span> <span className="text-xs text-ink-500">{p.entered ? p.entered.unitName : baseUnit}</span></td>
                    <td className="num text-end text-ink-700">{p.entered ? unitPrice(p.currency, p.entered.unitPriceE4, fmt) : <span className="text-ink-300">—</span>}</td>
                    <td className="num text-end font-bold text-ink-900">{usd(p.costE4)}</td>
                    <td><ChangeBadge value={p.changeBps} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}

/** "Sales & margins" tab: every sale with the cost booked that day, so earlier cheaper stock shows its higher margin; a row opens its invoice. */
export function SalesTab({ d, baseUnit, onOpen }: { d: ItemCostDetail; baseUnit: string; onOpen: (documentId: string) => void }) {
  const { t } = useTranslation();
  const link = useRowLink(onOpen);
  const { fmt } = useApp();
  const tot = d.salesTotals;
  const usdMoney = (minor: number) => money({ currency: 'USD', minor }, fmt);
  const usd = (e4: number) => unitPrice('USD', e4, fmt);
  const tone = (b: number | null) => (b === null ? 'text-ink-400' : b < 0 ? 'text-red-600' : 'text-emerald-700');
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-3">
        <Stat label={t('costs.sold')} icon="cart" value={fmtQty(tot.qtyE3, fmt)} sub={baseUnit} />
        <Stat label={t('costs.sales')} icon="banknote" value={usdMoney(tot.salesUsd)} />
        <Stat label={t('costs.cost')} icon="coins" value={usdMoney(tot.costUsd)} />
        <Stat label={t('costs.profit')} icon="trend" tone={tot.profitUsd < 0 ? 'bad' : 'good'} value={usdMoney(tot.profitUsd)} sub={tot.marginBps === null ? undefined : t('costs.marginOf', { pct: ltr(bps(tot.marginBps)) })} />
      </div>
      <section>
        <h3 className="text-[13px] font-bold text-ink-700">{t('costs.salesTitle')}</h3>
        <p className="mt-0.5 mb-3 text-xs text-ink-500">{t('costs.salesHint')}</p>
        <div className="card-flush">
          {d.sales.length === 0 ? (
            <Empty icon="cart" text={t('costs.noSales')} />
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-28">{t('common.date')}</th>
                  <th>{t('costs.invoice')}</th>
                  <th>{t('costs.customer')}</th>
                  <th className="w-24 text-end">{t('common.qty')}</th>
                  <th className="w-28 text-end">{t('costs.pricePer', { unit: baseUnit })}</th>
                  <th className="w-28 text-end">{t('costs.costPer', { unit: baseUnit })}</th>
                  <th className="w-28 text-end">{t('costs.profit')}</th>
                  <th className="w-24 text-end">{t('costs.margin')}</th>
                </tr>
              </thead>
              <tbody>
                {d.sales.map((r, i) => (
                  <tr key={`${r.documentId}-${i}`} className="row-link" {...link(r.documentId)}>
                    <td className="text-ink-600">{fmtDate(r.date, fmt.lang)}</td>
                    <td>
                      <span className="num font-semibold text-brand-700">{r.number}</span>
                      {r.type === 'sales_return' && <span className="ms-2"><Badge tone="amber">{t('costs.return')}</Badge></span>}
                    </td>
                    <td className="text-ink-700">{r.partyName ?? '—'}</td>
                    <td className="num text-end">{fmtQty(r.qtyE3, fmt)}</td>
                    <td className="num text-end">{usd(r.unitPriceE4)}</td>
                    <td className="num text-end text-ink-700">{usd(r.unitCostE4)}</td>
                    <td className={`num text-end font-semibold ${r.profitUsd < 0 ? 'text-red-600' : 'text-ink-900'}`}>{usdMoney(r.profitUsd)}</td>
                    <td className={`num text-end font-bold ${tone(r.marginBps)}`}>{r.marginBps === null ? '—' : bps(r.marginBps)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-ink-50 font-bold">
                  <td colSpan={3}>{t('costs.allSales')}</td>
                  <td className="num text-end">{fmtQty(tot.qtyE3, fmt)}</td>
                  <td />
                  <td />
                  <td className="num text-end">{usdMoney(tot.profitUsd)}</td>
                  <td className={`num text-end ${tone(tot.marginBps)}`}>{tot.marginBps === null ? '—' : bps(tot.marginBps)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
        {d.sales.length < tot.lines && <p className="mt-2 text-xs text-ink-500">{t('costs.latestOnly', { n: d.sales.length })}</p>}
      </section>
    </div>
  );
}

/** After a purchase: the items whose cost changed, with the margin their current price leaves on the new cost. */
export function CostChangesDialog({ items, onEdit, onClose }: { items: CostSummary[]; onEdit: (itemId: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const usd = (e4: number) => unitPrice('USD', e4, fmt);
  return (
    <Dialog title={t('costs.reviewTitle')} subtitle={t('costs.reviewHint')} icon="trend" onClose={onClose} size="xl" footer={<button className="btn btn-primary min-w-28" onClick={onClose}>{t('costs.later')}</button>}>
      <div className="card-flush">
        <table className="tbl">
          <thead>
            <tr>
              <th>{t('sale.item')}</th>
              <th className="w-28 text-end">{t('costs.previousCost')}</th>
              <th className="w-28 text-end">{t('costs.newCost')}</th>
              <th className="w-28">{t('costs.change')}</th>
              <th className="w-28 text-end">{t('costs.avgCost')}</th>
              <th className="w-28 text-end">{t('costs.retailPrice')}</th>
              <th className="w-28 text-end">{t('costs.marginOnNew')}</th>
              <th className="w-32" />
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.itemId}>
                <td>
                  <div className="font-semibold text-ink-900">{s.nameAr}</div>
                  <div className="num text-xs text-ink-500">{s.code}</div>
                </td>
                <td className="num text-end text-ink-600">{s.previous ? usd(s.previous.costE4) : '—'}</td>
                <td className="num text-end font-bold">{s.last ? usd(s.last.costE4) : '—'}</td>
                <td><ChangeBadge value={s.changeBps} /></td>
                <td className="num text-end text-ink-600">{usd(s.avgCostE4)}</td>
                <td className="num text-end">{s.basePrice ? unitPrice(s.basePrice.currency, s.basePrice.priceE4, fmt) : '—'}</td>
                <td className="text-end"><MarginCell price={s.basePrice ? { currency: s.basePrice.currency, e4: s.basePrice.priceE4 } : null} costE4={s.last?.costE4 ?? null} /></td>
                <td className="text-end"><button className="btn btn-sm" onClick={() => onEdit(s.itemId)}><Icon name="edit" />{t('costs.editPrice')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}
