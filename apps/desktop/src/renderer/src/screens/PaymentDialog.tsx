import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Money } from '@azizpos/core';
import type { Cart } from '../../../shared/sales';
import { call } from '../api';
import { useApp } from '../state';
import { money, moneyInput, parseAmount } from '../lib/format';
import { Callout, Check, Dialog, Field, MoneyInput, Segmented, useErrorText, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';
import type { PartyRow } from '../components/pickers';
import type { PricedCart } from './Sale';

interface Settlement {
  settled: boolean;
  due: { USD: Money; SYP: Money };
  change: { money: Money } | null;
  debt: { money: Money } | null;
  rounding: Money;
}

const APPROVAL_KEYS: Record<string, string> = {
  'sale.discount_above_limit': 'discount',
  'sale.price_override': 'priceOverride',
  'sale.credit': 'credit',
  'sale.credit_over_limit': 'creditOverLimit',
  'stock.adjust': 'negativeStock',
};

/** Round-up steps for "quick cash" buttons, in minor units (cents / old pounds). */
const STEPS: Record<'USD' | 'SYP', number[]> = {
  USD: [500, 1_000, 2_000, 5_000, 10_000],
  SYP: [5_000, 10_000, 50_000, 100_000, 500_000],
};
const roundUp = (m: number, step: number) => (m % step === 0 ? m : m + step - (m % step));
/** The amount due plus up to three larger, rounder amounts a customer is likely to hand over. */
function quickAmounts(due: number, c: 'USD' | 'SYP'): number[] {
  const out = [due];
  for (const s of STEPS[c]) {
    const v = roundUp(due, s);
    if (v > due && !out.includes(v)) out.push(v);
    if (out.length === 4) break;
  }
  return out;
}

export function PaymentDialog({ cart, priced, party, onClose, onPosted }: { cart: Cart; priced: PricedCart; party: PartyRow | null; onClose: () => void; onPosted: (r: { id: string; number: string; change: Money | null; debt: Money | null; printError: string | null }) => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const errText = useErrorText();
  const withApproval = useWithApproval();
  // Default: the customer pays the whole amount in the invoice currency.
  const [usd, setUsd] = useState(priced.currency === 'USD' ? moneyInput(priced.totals.total, fmt) : '');
  const [syp, setSyp] = useState(priced.currency === 'SYP' ? moneyInput(priced.totals.total, fmt) : '');
  const [changeCurrency, setChangeCurrency] = useState<'USD' | 'SYP'>('SYP');
  const [credit, setCredit] = useState(false);
  const [s, setS] = useState<Settlement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tenders = () => {
    const u = parseAmount(usd, 'USD', fmt);
    const sy = parseAmount(syp, 'SYP', fmt);
    if (!u || !sy) return null;
    return [u, sy].filter((m) => m.minor > 0).map((m) => ({ currency: m.currency, minor: m.minor }));
  };

  useEffect(() => {
    const tn = tenders();
    if (!tn) return;
    const h = setTimeout(() => {
      call<{ settlement: Settlement }>('sales.preview', { cart, payment: { tenders: tn, changeCurrency, credit } })
        .then((r) => {
          setS(r.settlement);
          setError(null);
        })
        .catch((e: unknown) => setError(errText(e)));
    }, 80);
    return () => clearTimeout(h);
  }, [usd, syp, changeCurrency, credit]);

  const confirm = async () => {
    const tn = tenders();
    if (!tn || busy) return;
    setBusy(true);
    try {
      const r = await withApproval(
        (tok) => call<{ id: string; number: string; change: Money | null; debt: Money | null; printError: string | null }>('sales.post', { cart, payment: { tenders: tn, changeCurrency, credit }, approvals: tok }),
        (perm) => APPROVAL_KEYS[perm] ?? 'discount',
      );
      onPosted(r);
    } catch (e) {
      if (!(e instanceof Error && e.message === 'cancelled')) setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  /** What the whole invoice costs in one currency (the other one is the converted total). */
  const dueIn = (c: 'USD' | 'SYP') => (c === priced.currency ? priced.totals.total : priced.otherTotal);
  const payAll = (c: 'USD' | 'SYP', minor: number) => {
    const text = moneyInput({ currency: c, minor }, fmt);
    if (c === 'USD') {
      setUsd(text);
      setSyp('');
    } else {
      setSyp(text);
      setUsd('');
    }
  };

  const tender = (c: 'USD' | 'SYP') => (
    <div className="rounded-xl border border-ink-150 p-3.5">
      <Field label={c === 'USD' ? t('pay.paidUsd') : t('pay.paidSyp')}>
        <MoneyInput
          size="lg"
          currency={c}
          value={c === 'USD' ? usd : syp}
          onChange={c === 'USD' ? setUsd : setSyp}
          autoFocus={priced.currency === c}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === 'Enter' && void confirm()}
        />
      </Field>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {quickAmounts(dueIn(c).minor, c).map((m, i) => (
          <button key={m} type="button" className={`btn btn-sm ${i === 0 ? 'btn-soft' : ''}`} onClick={() => payAll(c, m)}>
            {i === 0 && <Icon name="check" />}
            <span className="num">{money({ currency: c, minor: m }, fmt)}</span>
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <Dialog
      title={t('pay.title')}
      icon="banknote"
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary btn-lg min-w-52" disabled={busy || !s?.settled} onClick={() => void confirm()}>
            <Icon name="check" />
            {t('pay.confirm')}
            <kbd className="ms-1 rounded border border-white/30 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">Enter</kbd>
          </button>
        </>
      }
    >
      <div className="grid grid-cols-5 gap-4">
        <div className="col-span-3 space-y-3">
          <div className="flex items-end justify-between rounded-xl bg-ink-50 px-4 py-3.5">
            <div>
              <div className="text-xs font-semibold text-ink-500">{t('pay.due')}</div>
              <div className="num text-start text-[28px] font-bold leading-tight text-ink-900">{money(priced.totals.total, fmt)}</div>
            </div>
            <div className="num text-[17px] font-semibold text-ink-500">{money(priced.otherTotal, fmt)}</div>
          </div>
          {tender('USD')}
          {tender('SYP')}
        </div>

        <div className="col-span-2 flex flex-col gap-3">
          {/* Status first: what to give back (or what is still missing), large; the change currency beside it. */}
          <div className={`rounded-xl p-4 ${!s ? 'bg-ink-50' : !s.settled ? 'bg-red-50' : 'bg-emerald-50'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`text-xs font-semibold ${!s ? 'text-ink-500' : !s.settled ? 'text-red-700' : 'text-emerald-800'}`}>
                {!s ? t('pay.due') : !s.settled ? t('pay.remaining') : s.change ? t('pay.change') : t('pay.settled')}
              </span>
              <span className="flex items-center gap-1.5 text-[11px] text-ink-500">
                {t('pay.changeIn')}
                <Segmented size="sm" label={t('pay.changeIn')} value={changeCurrency} onChange={setChangeCurrency} options={[['SYP', t('common.syp')], ['USD', t('common.usd')]]} />
              </span>
            </div>
            {s && s.settled && s.change && <div data-testid="pay-change" className="num mt-1.5 text-start text-[40px] font-bold leading-tight text-emerald-700">{money(s.change.money, fmt)}</div>}
            {s && s.settled && !s.change && <div className="mt-2 flex items-center gap-2 text-[17px] font-bold text-emerald-800"><Icon name="checkCircle" className="size-6" />{s.debt ? t('pay.onAccount') : t('pay.noChange')}</div>}
            {s && !s.settled && (
              <>
                <div className="num mt-1.5 text-start text-[30px] font-bold leading-tight text-red-700">{money(s.due.USD, fmt)}</div>
                <div className="num text-start text-[16px] font-semibold text-red-600">{money(s.due.SYP, fmt)}</div>
              </>
            )}
            {s?.debt && <div className="mt-2 text-[13px] text-ink-700">{t('pay.debt')}: <b className="num">{money(s.debt.money, fmt)}</b></div>}
            {s && s.rounding.minor !== 0 && <div className="mt-2 text-xs text-ink-500">{t('pay.rounding')}: <span className="num">{money(s.rounding, fmt)}</span></div>}
          </div>
          {/* What was typed, as the cashier will count it back. */}
          {(() => {
            const paid = (tenders() ?? []).map((m) => money(m, fmt));
            return paid.length > 0 && <div className="rounded-xl border border-ink-150 px-4 py-3 text-[13px] text-ink-600">{t('pay.paidSum')}: <b className="num text-ink-900">{paid.join(' + ')}</b></div>;
          })()}
          {party && party.kind !== 'supplier' && (
            <div className="rounded-xl border border-ink-150 p-3">
              <Check label={t('pay.credit')} hint={party.nameAr} checked={credit} onChange={setCredit} />
            </div>
          )}
          {error && <Callout tone="red">{error}</Callout>}
        </div>
      </div>
    </Dialog>
  );
}
