import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { convert, type Money } from '@azizpos/core';
import type { Cart } from '../../../shared/sales';
import { call } from '../api';
import { useApp } from '../state';
import { money, moneyInput, parseAmount } from '../lib/format';
import { Check, Dialog, Field, useErrorText, useWithApproval } from '../components/ui';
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

export function PaymentDialog({ cart, priced, party, onClose, onPosted }: { cart: Cart; priced: PricedCart; party: PartyRow | null; onClose: () => void; onPosted: (r: { number: string; change: Money | null; printError: string | null }) => void }) {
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
        (tok) => call<{ number: string; change: Money | null; printError: string | null }>('sales.post', { cart, payment: { tenders: tn, changeCurrency, credit }, approvals: tok }),
        (perm) => APPROVAL_KEYS[perm] ?? 'discount',
      );
      onPosted(r);
    } catch (e) {
      if (!(e instanceof Error && e.message === 'cancelled')) setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const fillExact = (c: 'USD' | 'SYP') => {
    const totalOther = c === priced.currency ? priced.totals.total : priced.otherTotal;
    if (c === 'USD') {
      setUsd(moneyInput(totalOther, fmt));
      setSyp('');
    } else {
      setSyp(moneyInput(c === 'SYP' && priced.currency === 'USD' ? priced.otherTotal : convert(priced.totals.total, 'SYP', priced.rateE4), fmt));
      setUsd('');
    }
  };

  return (
    <Dialog
      title={t('pay.title')}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary px-6 py-2 text-base" disabled={busy || !s?.settled} onClick={() => void confirm()}>{t('pay.confirm')}</button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-3">
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-xs text-slate-500">{t('pay.due')}</div>
            <div className="num text-2xl font-bold">{money(priced.totals.total, fmt)}</div>
            <div className="num text-lg text-slate-600">{money(priced.otherTotal, fmt)}</div>
          </div>
          <Field label={t('pay.paidUsd')}>
            <input className="input num py-2 text-lg" value={usd} autoFocus={priced.currency === 'USD'} onFocus={(e) => e.target.select()} onChange={(e) => setUsd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void confirm()} />
          </Field>
          <Field label={t('pay.paidSyp')}>
            <input className="input num py-2 text-lg" value={syp} autoFocus={priced.currency === 'SYP'} onFocus={(e) => e.target.select()} onChange={(e) => setSyp(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void confirm()} />
          </Field>
          <div className="flex gap-2">
            <button className="btn flex-1" onClick={() => fillExact('USD')}>{t('pay.exactUsd')}</button>
            <button className="btn flex-1" onClick={() => fillExact('SYP')}>{t('pay.exactSyp')}</button>
          </div>
        </div>
        <div className="space-y-3">
          <Field label={t('pay.changeIn')}>
            <div className="flex gap-2">
              {(['SYP', 'USD'] as const).map((c) => (
                <button key={c} className={`btn flex-1 ${changeCurrency === c ? 'btn-primary' : ''}`} onClick={() => setChangeCurrency(c)}>{c === 'USD' ? t('common.usd') : t('common.syp')}</button>
              ))}
            </div>
          </Field>
          {party && party.kind !== 'supplier' && <Check label={t('pay.credit')} checked={credit} onChange={setCredit} />}
          {s && (
            <div className="space-y-2 rounded-xl border border-slate-200 p-3">
              {s.change && (
                <div>
                  <div className="text-xs text-slate-500">{t('pay.change')}</div>
                  <div className="num text-3xl font-bold text-emerald-700">{money(s.change.money, fmt)}</div>
                </div>
              )}
              {!s.settled && (
                <div>
                  <div className="text-xs text-red-600">{t('pay.remaining')}</div>
                  <div className="num text-xl font-bold text-red-700">{money(s.due.USD, fmt)}</div>
                  <div className="num text-lg text-red-700">{money(s.due.SYP, fmt)}</div>
                </div>
              )}
              {s.debt && <div className="text-sm">{t('pay.debt')}: <b className="num">{money(s.debt.money, fmt)}</b></div>}
              {s.rounding.minor !== 0 && <div className="text-xs text-slate-500">{t('pay.rounding')}: <span className="num">{money(s.rounding, fmt)}</span></div>}
            </div>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      </div>
    </Dialog>
  );
}
