/**
 * Change the price of one sale line (DECISIONS T62). The price is typed in the invoice currency
 * and applies to this invoice only. The main process checks it against the item's last and
 * average cost: everyone who sells is warned when it is below cost; only users with `cost.view`
 * see the costs and the margin. Warn only: the price can still be applied.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { convertUnit } from '@azizpos/core';
import type { CartLine } from '../../../shared/sales';
import type { LinePriceCheck } from '../../../shared/costs';
import { call } from '../api';
import { useApp } from '../state';
import { bps, date as fmtDate, money, parseUnitPrice, qty as fmtQty, unitPrice, unitPriceInput } from '../lib/format';
import { Callout, Dialog, Field, currencyMark, useErrorText } from '../components/ui';
import { Icon } from '../components/icons';
import { itemDetail, type ItemDetail } from '../components/pickers';
import { TONE_TEXT, ltr, marginTone, useMarginThreshold } from '../components/costs';
import type { PricedLine } from './Sale';

type Costs = NonNullable<LinePriceCheck['costs']>;

export function PriceDialog({ currency, rateE4, cartLine, line, onApply, onClose }: {
  currency: 'USD' | 'SYP';
  rateE4: number | null;
  cartLine: CartLine;
  /** The line as last priced; missing while the cart cannot be priced (e.g. an item with no price yet). */
  line: PricedLine | undefined;
  /** The new price in the invoice currency; null = back to the listed price. */
  onApply: (priceOverrideE4: number | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { fmt, can } = useApp();
  const errText = useErrorText();
  const [detail, setDetail] = useState<ItemDetail | null>(null);
  useEffect(() => void itemDetail(cartLine.itemId).then(setDetail).catch(() => undefined), [cartLine.itemId]);

  const listedE4 = line?.listedPriceE4 ?? null;
  const [text, setText] = useState(() => (line && !line.noPrice ? unitPriceInput(currency, line.unitPriceE4, fmt) : ''));
  const priceE4 = text.trim() === '' ? null : parseUnitPrice(text, currency, fmt);

  const [check, setCheck] = useState<LinePriceCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const discountKey = JSON.stringify(cartLine.discount ?? null);
  useEffect(() => {
    if (priceE4 === null) {
      setCheck(null);
      setError(null);
      return;
    }
    let live = true;
    const h = setTimeout(() => {
      call<LinePriceCheck[]>('sales.checkPrices', { currency, lines: [{ itemId: cartLine.itemId, unitId: cartLine.unitId, qtyE3: cartLine.qtyE3, unitPriceE4: priceE4, discount: cartLine.discount ?? null }] })
        .then(([r]) => live && (setCheck(r ?? null), setError(null)))
        .catch((e: unknown) => live && (setCheck(null), setError(errText(e))));
    }, 150);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [priceE4, currency, cartLine.itemId, cartLine.unitId, cartLine.qtyE3, discountKey, errText]);

  const lang = (x: { nameAr: string; nameEn: string | null }) => (fmt.lang === 'en' && x.nameEn ? x.nameEn : x.nameAr);
  const unit = detail?.units.find((u) => u.id === cartLine.unitId);
  const unitName = unit ? lang(unit) : line ? lang({ nameAr: line.unitNameAr, nameEn: line.unitNameEn }) : '';
  const itemName = detail ? lang(detail.item) : line ? lang(line) : '';
  const other = currency === 'USD' ? 'SYP' : 'USD';
  const inOther = (e4: number) => (rateE4 ? unitPrice(other, convertUnit({ currency, e4 }, other, rateE4).e4, fmt) : null);

  // The same price as listed is not a price change (no approval needed).
  const apply = () => priceE4 !== null && onApply(priceE4 === listedE4 ? null : priceE4);
  const d = cartLine.discount;
  const discountText = d ? (d.kind === 'percent' ? bps(d.bps) : money({ currency, minor: d.minor }, fmt)) : null;

  return (
    <Dialog
      title={t('sale.priceOverride')}
      icon="tag"
      size="md"
      subtitle={<span><bdi className="font-semibold text-ink-800">{itemName}</bdi> · {unitName} · <span className="num">{fmtQty(cartLine.qtyE3, fmt)}</span></span>}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          {line?.overridden && listedE4 !== null && <button className="btn" onClick={() => onApply(null)}><Icon name="undo" />{t('sale.priceDlg.backToListed')}</button>}
          <button className="btn btn-primary min-w-28" disabled={priceE4 === null} onClick={apply}>{t('common.apply')}</button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-lg bg-ink-50 px-3.5 py-2.5 text-[13px]">
          <span className="text-ink-500">{t('sale.priceDlg.listed')}</span>
          {listedE4 === null ? (
            <span className="text-ink-400">{t('sale.priceDlg.noListed')}</span>
          ) : (
            <span className="flex items-baseline gap-2">
              <span className="num font-semibold text-ink-800">{unitPrice(currency, listedE4, fmt)}</span>
              {inOther(listedE4) && <span className="num text-xs text-ink-400">≈ {inOther(listedE4)}</span>}
            </span>
          )}
        </div>

        <Field label={t('sale.priceDlg.newPrice', { unit: unitName })}>
          <div className="relative">
            <input
              className="input input-lg num px-14 text-center text-xl font-semibold"
              autoFocus
              value={text}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && apply()}
            />
            <span className="pointer-events-none absolute inset-y-0 end-4 flex items-center text-sm font-semibold text-ink-400">{currencyMark(currency)}</span>
          </div>
        </Field>

        <div className="flex items-start justify-between gap-3 text-[13px]">
          <span className="num text-ink-400">{priceE4 !== null && inOther(priceE4) ? `≈ ${inOther(priceE4)}` : priceE4 === null && text.trim() !== '' ? t('sale.priceDlg.invalid') : ' '}</span>
          {check && (
            <span className="text-end">
              <span className="text-ink-500">{t('sale.priceDlg.lineTotal')} </span>
              <span className="num font-bold text-ink-900">{money(check.lineNet, fmt)}</span>
              {discountText && <span className="block text-xs text-emerald-700">{t('sale.priceDlg.afterDiscount', { discount: ltr(discountText) })}</span>}
            </span>
          )}
        </div>

        {error && <Callout tone="red">{error}</Callout>}

        {check?.costs && <CostTiles costs={check.costs} unitName={unitName} currency={currency} rateE4={rateE4} />}

        {check?.below && (
          <Callout tone="red" icon="alert">
            <div className="font-semibold">{t('sale.priceDlg.belowCost')}</div>
            {check.costs && (
              <div className="mt-0.5 space-y-0.5">
                {check.costs.last && check.costs.last.profitE4 < 0 && <div>{t('sale.priceDlg.belowLast', { amount: ltr(unitPrice('USD', -check.costs.last.profitE4, fmt)) })}</div>}
                {check.costs.average && check.costs.average.profitE4 < 0 && <div>{t('sale.priceDlg.belowAverage', { amount: ltr(unitPrice('USD', -check.costs.average.profitE4, fmt)) })}</div>}
              </div>
            )}
          </Callout>
        )}

        {!can('sale.price_override') && priceE4 !== null && priceE4 !== listedE4 && (
          <p className="flex items-center gap-1.5 text-xs text-ink-500"><Icon name="lock" className="size-3.5" />{t('sale.priceDlg.needsApproval')}</p>
        )}
      </div>
    </Dialog>
  );
}

/** Last and average cost of the unit being sold, each with the profit the typed price leaves. */
function CostTiles({ costs, unitName, currency, rateE4 }: { costs: Costs; unitName: string; currency: 'USD' | 'SYP'; rateE4: number | null }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const threshold = useMarginThreshold();
  if (!costs.last && !costs.average) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-ink-200 px-4 py-3 text-xs text-ink-500">
        <Icon name="coins" className="size-4 shrink-0 text-ink-400" />
        {t('costs.noCost')}
      </div>
    );
  }
  const usd = (e4: number) => unitPrice('USD', e4, fmt);
  const inDoc = (e4: number) => (currency === 'SYP' && rateE4 ? unitPrice('SYP', convertUnit({ currency: 'USD', e4 }, 'SYP', rateE4).e4, fmt) : null);
  const tile = (label: string, c: { unitCostE4: number; profitE4: number; marginBps: number | null; markupBps: number | null } | null, sub: string | null) => (
    <div className="min-w-0 rounded-xl border border-ink-150 bg-ink-50/60 px-3.5 py-3">
      <div className="text-xs font-semibold text-ink-500">{label}</div>
      {c ? (
        <>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="num text-[17px] font-bold text-ink-900">{usd(c.unitCostE4)}</span>
            {inDoc(c.unitCostE4) && <span className="num text-xs text-ink-400">≈ {inDoc(c.unitCostE4)}</span>}
          </div>
          {sub && <div className="mt-0.5 truncate text-xs text-ink-500">{sub}</div>}
          <div className={`mt-1.5 text-xs font-semibold tabular-nums ${TONE_TEXT[marginTone(c.profitE4, c.markupBps, threshold)]}`}>
            {c.profitE4 < 0
              ? t('costs.belowCost', { amount: ltr(usd(-c.profitE4)) })
              : t('costs.profitHint', { amount: ltr(usd(c.profitE4)), pct: c.marginBps === null ? '—' : ltr(bps(c.marginBps)) })}
          </div>
        </>
      ) : (
        <div className="mt-1 text-xs text-ink-400">{t('costs.noPurchase')}</div>
      )}
    </div>
  );
  const last = costs.last;
  return (
    <section>
      <div className="mb-1.5 text-xs font-semibold text-ink-500">{t('sale.priceDlg.costsPer', { unit: unitName })}</div>
      <div className="grid grid-cols-2 gap-3">
        {tile(t('costs.lastCost'), last, last ? [last.partyName ?? (last.type === 'opening_stock' ? t('costs.opening') : null), fmtDate(last.date, fmt.lang)].filter(Boolean).join(' · ') : null)}
        {tile(t('costs.avgCost'), costs.average, costs.average ? t('costs.onStock', { qty: fmtQty(costs.average.stockQtyE3, fmt) }) : null)}
      </div>
    </section>
  );
}
