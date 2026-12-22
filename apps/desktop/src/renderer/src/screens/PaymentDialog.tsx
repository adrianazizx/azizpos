import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { convert, usdEquivalent, type Money } from '@azizpos/core';
import type { Cart } from '../../../shared/sales';
import { ApiError, call } from '../api';
import { useApp } from '../state';
import { money, moneyInput, parseAmount } from '../lib/format';
import { Callout, Check, Dialog, Field, Kbd, MoneyInput, Segmented, initials, useConfirm, useErrorText, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';
import { PartyPicker, PhoneMatch, usePhoneLookup, useBalanceText, type PartyRow } from '../components/pickers';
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
/** Change above this (USD cents) on a payment of more than twice the invoice is asked about: a slip, or a code typed into the box. */
const ODD_CHANGE_USD = 10_000;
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

/**
 * Taking payment. The customer can be attached here too (DECISIONS T64): type their phone number; a
 * number that is already registered shows that customer to use, a new one asks for a name.
 */
export function PaymentDialog({ cart, priced, party, onParty, onClose, onPosted }: { cart: Cart; priced: PricedCart; party: PartyRow | null; onParty: (p: PartyRow | null) => void; onClose: () => void; onPosted: (r: { id: string; number: string; change: Money | null; debt: Money | null; printError: string | null }) => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const errText = useErrorText();
  const withApproval = useWithApproval();
  const ask = useConfirm();
  // Default: the customer pays the whole amount in the invoice currency; on account, nothing now (T82).
  const wholeAmount = { usd: priced.currency === 'USD' ? moneyInput(priced.totals.total, fmt) : '', syp: priced.currency === 'SYP' ? moneyInput(priced.totals.total, fmt) : '' };
  const [usd, setUsd] = useState(wholeAmount.usd);
  const [syp, setSyp] = useState(wholeAmount.syp);
  /** The amounts the window filled in itself. While the boxes still hold them, a new total or "on account" replaces them. */
  const filled = useRef(wholeAmount);
  const untouched = () => usd === filled.current.usd && syp === filled.current.syp;
  const fill = (a: { usd: string; syp: string }) => {
    filled.current = a;
    setUsd(a.usd);
    setSyp(a.syp);
  };
  const [changeCurrency, setChangeCurrency] = useState<'USD' | 'SYP'>('SYP');
  const [credit, setCredit] = useState(false);
  const [s, setS] = useState<Settlement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usdRef = useRef<HTMLInputElement>(null);
  const sypRef = useRef<HTMLInputElement>(null);
  const boxOf = (c: 'USD' | 'SYP') => (c === 'USD' ? usdRef : sypRef);
  /** Back to a money box, so that Enter confirms (a button just clicked would take it instead). */
  const focusBox = (c: 'USD' | 'SYP' = priced.currency) => setTimeout(() => boxOf(c).current?.focus(), 0);

  // The customer's price level can change the total: the untouched default amount follows it.
  const total = priced.totals.total.minor;
  const shownTotal = useRef(total);
  const [repriced, setRepriced] = useState(false);
  useEffect(() => {
    if (total === shownTotal.current) return;
    shownTotal.current = total;
    setRepriced(true);
    if (!credit && untouched()) fill(wholeAmount);
  }, [total]);

  /** On account: the amount filled in goes to zero, unless the cashier typed what was paid. */
  const chooseCredit = (on: boolean) => {
    setCredit(on);
    if (untouched()) fill(on ? { usd: '', syp: '' } : wholeAmount);
    focusBox();
  };

  const attach = (p: PartyRow | null) => {
    onParty(p);
    if (!p && credit) chooseCredit(false);
    else focusBox();
  };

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
  }, [usd, syp, changeCurrency, credit, cart]);

  const confirm = async () => {
    const tn = tenders();
    if (!tn || busy) return;
    setBusy(true);
    try {
      const paidUsd = tn.reduce((a, m) => a + usdEquivalent(m, priced.rateE4).minor, 0);
      const dueUsd = usdEquivalent(priced.totals.total, priced.rateE4).minor;
      if (paidUsd - dueUsd > ODD_CHANGE_USD && paidUsd > 2 * dueUsd) {
        const change = { currency: changeCurrency, minor: convert({ currency: 'USD', minor: paidUsd - dueUsd }, changeCurrency, priced.rateE4).minor };
        const sure = await ask({ title: t('pay.oddTitle'), body: t('pay.oddBody', { paid: tn.map((m) => money(m, fmt)).join(' + '), due: money(priced.totals.total, fmt), change: money(change, fmt) }), confirmLabel: t('pay.oddYes'), danger: true, focusCancel: true });
        if (!sure) return focusBox();
      }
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
    focusBox(c);
  };

  // What the customer owes now and would owe after this invoice, against their limit.
  const debtUsd = party ? party.balances.filter((b) => b.ledger === 'receivable').reduce((a, b) => a + b.usd, 0) : 0;
  const newDebtUsd = s?.debt ? usdEquivalent(s.debt.money, priced.rateE4).minor : 0;
  const limitUsd = party?.creditLimitUsd ?? null;
  const overLimit = credit && limitUsd !== null && debtUsd + newDebtUsd > limitUsd;
  const inUsd = (minor: number) => money({ currency: 'USD', minor }, fmt);

  const tender = (c: 'USD' | 'SYP') => (
    <div className="rounded-xl border border-ink-150 p-3.5">
      <Field label={c === 'USD' ? t('pay.paidUsd') : t('pay.paidSyp')}>
        <MoneyInput
          size="lg"
          currency={c}
          value={c === 'USD' ? usd : syp}
          onChange={c === 'USD' ? setUsd : setSyp}
          ref={boxOf(c)}
          autoFocus={priced.currency === c}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault(); // or this same Enter would answer the question confirm() may open
            void confirm();
          }}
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
          <CustomerRow party={party} onAttach={attach} />
          {repriced && party && <Callout tone="blue" icon="tag">{t('phoneLookup.repriced', { total: money(priced.totals.total, fmt) })}</Callout>}
          {tender('USD')}
          {tender('SYP')}
        </div>

        <div className="col-span-2 flex flex-col gap-3">
          {/* Status first: what to give back (or what is still missing), large; the change currency beside it. */}
          <div className={`rounded-xl p-4 ${!s ? 'bg-ink-50' : !s.settled ? 'bg-red-50' : 'bg-emerald-50'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`text-xs font-semibold ${!s ? 'text-ink-500' : !s.settled ? 'text-red-700' : 'text-emerald-800'}`}>
                {!s ? t('pay.due') : !s.settled ? t('pay.remaining') : s.debt ? t('pay.accountShort') : s.change ? t('pay.change') : t('pay.settled')}
              </span>
              <span className="flex items-center gap-1.5 text-[11px] text-ink-500">
                {t('pay.changeIn')}
                <Segmented size="sm" label={t('pay.changeIn')} value={changeCurrency} onChange={(c) => { setChangeCurrency(c); focusBox(); }} options={[['SYP', t('common.syp')], ['USD', t('common.usd')]]} />
              </span>
            </div>
            {s && s.settled && s.change && <div data-testid="pay-change" className="num mt-1.5 text-start text-[40px] font-bold leading-tight text-emerald-700">{money(s.change.money, fmt)}</div>}
            {s && s.settled && !s.change && <div className="mt-2 flex items-center gap-2 text-[17px] font-bold text-emerald-800"><Icon name="checkCircle" className="size-6" />{s.debt ? t(s.debt.money.minor > 0 && (tenders() ?? []).length > 0 ? 'pay.onAccount' : 'pay.allOnAccount') : t('pay.noChange')}</div>}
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
              <Check label={t('pay.credit')} hint={party.nameAr} checked={credit} onChange={chooseCredit} />
              <dl className="mt-2.5 space-y-1 border-t border-ink-100 pt-2.5 text-[13px]" data-testid="pay-credit">
                <CreditRow label={t('pay.owesNow')} value={inUsd(debtUsd)} />
                {credit && <CreditRow label={t('pay.owesAfter')} value={inUsd(debtUsd + newDebtUsd)} strong bad={overLimit} />}
                {limitUsd !== null && <CreditRow label={t('pay.limitLeft', { limit: inUsd(limitUsd) })} value={inUsd(limitUsd - debtUsd - (credit ? newDebtUsd : 0))} bad={overLimit} />}
              </dl>
              {overLimit && <p className="mt-2 text-xs font-semibold text-red-700">{t('pay.overLimit')}</p>}
              {credit && s?.settled && newDebtUsd === 0 && <p className="mt-2 text-xs font-semibold text-amber-800">{t('pay.nothingOnAccount')}</p>}
            </div>
          )}
          {error && <Callout tone="red">{error}</Callout>}
        </div>
      </div>
    </Dialog>
  );
}

function CreditRow({ label, value, strong, bad }: { label: string; value: string; strong?: boolean; bad?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-ink-500">{label}</dt>
      <dd className={`num ${strong ? 'text-[15px] font-bold' : 'font-semibold'} ${bad ? 'text-red-700' : 'text-ink-900'}`}>{value}</dd>
    </div>
  );
}

/**
 * Who the invoice is for. Walk-in: a phone box (F3) that finds the customer with that number or, for a
 * number nobody has, adds a new customer by name. Attached: the customer, to change or remove.
 */
function CustomerRow({ party, onAttach }: { party: PartyRow | null; onAttach: (p: PartyRow | null) => void }) {
  const { t } = useTranslation();
  const { can } = useApp();
  const errText = useErrorText();
  const balance = useBalanceText();
  const canCreate = can('party.create') || can('party.edit');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const lookup = usePhoneLookup(phone);
  const found = lookup.match;

  const use = (p: PartyRow | null) => {
    setPicker(false);
    setPhone('');
    setName('');
    setError(null);
    onAttach(p);
  };

  // F3: the phone box (or, with a customer attached, the customer search). Swapped in a layout effect, so a key
  // pressed the moment a customer is attached or the picker closes sees that already (T65).
  useLayoutEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'F3' || picker) return;
      e.preventDefault();
      if (party) setPicker(true);
      else phoneRef.current?.focus();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  /** Enter in the phone box: use the customer who has the number, or go on to their name. */
  const phoneEnter = async () => {
    if (!lookup.key || busy) return;
    const p = found ?? (await lookup.check().catch(() => null));
    if (p) use(p);
    else if (canCreate) setTimeout(() => nameRef.current?.focus(), 0);
  };

  const addNew = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (await lookup.check()) return;
      use(await call<PartyRow>('parties.quickAdd', { nameAr: name.trim(), phone: phone.trim() }));
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'errors.party_phone_taken' && (await lookup.check().catch(() => null)))) setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const pickerDialog = picker && <PartyPicker kind="customer" allowCreate onClose={() => setPicker(false)} onPick={use} />;

  if (party) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-2.5" data-testid="pay-customer">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-100 text-[13px] font-bold text-brand-800">{initials(party.nameAr)}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs text-ink-500">{t('sale.customer')}</span>
          <span className="block truncate text-[14.5px] font-bold text-ink-900">{party.nameAr}</span>
          <span className="block truncate text-xs text-ink-500">
            <span className="num">{party.code}</span>
            {party.phone && <> · <bdi className="num">{party.phone}</bdi></>}
            {balance(party) && <> · {t('parties.balances')}: <span className="num">{balance(party)}</span></>}
          </span>
        </span>
        <button type="button" className="btn btn-sm" onClick={() => setPicker(true)}>{t('phoneLookup.change')}<Kbd>F3</Kbd></button>
        <button type="button" className="btn btn-ghost btn-sm btn-icon hover:!bg-red-50 hover:!text-red-600" title={t('phoneLookup.remove')} aria-label={t('phoneLookup.remove')} onClick={() => use(null)}><Icon name="x" /></button>
        {pickerDialog}
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-ink-150 p-3.5">
      <div className="flex items-end gap-2">
        <Field label={t('phoneLookup.label')} className="min-w-0 flex-1">
          <div className="relative">
            <Icon name="phone" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-400" />
            <input
              ref={phoneRef}
              className="input num ps-9 pe-12"
              inputMode="tel"
              placeholder={t('phoneLookup.placeholder')}
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void phoneEnter();
                }
              }}
            />
            <Kbd className="pointer-events-none absolute inset-y-0 end-3 my-auto">F3</Kbd>
          </div>
        </Field>
        <button type="button" className="btn" onClick={() => setPicker(true)}><Icon name="search" />{t('phoneLookup.byName')}</button>
      </div>
      {found && <PhoneMatch party={found} onUse={() => use(found)} enterKey />}
      {!found && lookup.key && canCreate && (
        <div className="flex items-end gap-2">
          <Field label={t('phoneLookup.newName')} className="min-w-0 flex-1">
            <input
              ref={nameRef}
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void addNew();
                }
              }}
            />
          </Field>
          <button type="button" className="btn btn-soft" disabled={!name.trim() || busy || !lookup.settled} onClick={() => void addNew()}><Icon name="plus" />{t('phoneLookup.add')}</button>
        </div>
      )}
      {!found && lookup.settled && !canCreate && <div className="flex items-center gap-1.5 text-xs text-ink-500"><Icon name="info" className="size-3.5" />{t('phoneLookup.noMatch')}</div>}
      {error && <Callout tone="red">{error}</Callout>}
      {pickerDialog}
    </div>
  );
}
