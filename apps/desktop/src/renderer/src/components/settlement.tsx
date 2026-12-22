import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { convert, type Money } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { money, moneyInput, parseAmount } from '../lib/format';
import { Callout, Check, Dialog, Field, MoneyInput, PickerButton, Segmented, useErrorText, useToast, useWithApproval } from './ui';
import { Icon } from './icons';
import { PartyPicker, type PartyRow } from './pickers';

type Kind = 'receipt' | 'payment';
type Ledger = 'receivable' | 'payable';
type Cur = 'USD' | 'SYP';

/** What the party owes us (receivable) or we owe them (payable) in one currency; 0 when nothing. */
export function owedOn(p: PartyRow, ledger: Ledger, c: Cur): number {
  const v = p.balances.filter((b) => b.ledger === ledger && b.currency === c).reduce((a, b) => a + b.amount, 0);
  return ledger === 'receivable' ? Math.max(0, v) : Math.max(0, -v);
}

/** The ledger and balance currency to start with: the one that has something to settle (USD first). */
function defaultsFor(kind: Kind, p: PartyRow | null): { ledger: Ledger; currency: Cur } {
  const ledger: Ledger = kind === 'receipt' ? 'receivable' : 'payable';
  if (!p) return { ledger, currency: 'USD' };
  const currency: Cur = owedOn(p, ledger, 'USD') === 0 && owedOn(p, ledger, 'SYP') > 0 ? 'SYP' : 'USD';
  return { ledger, currency };
}

export interface SettlementResult {
  id: string;
  number: string;
  settled: Money;
  exchangeGainUsd: Money;
}

/**
 * A receipt (customer pays a debt) or payment (we pay a supplier) voucher: the form's state, a
 * live preview of what the amounts settle and what stays owed, and posting (with a manager's
 * approval when the user may not post vouchers). DECISIONS T61.
 */
export function useSettlement(kind: Kind, initialParty: PartyRow | null) {
  const { fmt, rate } = useApp();
  const withApproval = useWithApproval();
  const [party, setPartyState] = useState<PartyRow | null>(initialParty);
  const start = defaultsFor(kind, initialParty);
  const [ledger, setLedger] = useState<Ledger>(start.ledger);
  const [currency, setCurrency] = useState<Cur>(start.currency);
  const [usd, setUsd] = useState('');
  const [syp, setSyp] = useState('');
  const [notes, setNotes] = useState('');

  const setParty = (p: PartyRow | null) => {
    setPartyState(p);
    const d = defaultsFor(kind, p);
    setLedger(d.ledger);
    setCurrency(d.currency);
  };
  const parsed = [parseAmount(usd, 'USD', fmt), parseAmount(syp, 'SYP', fmt)];
  const invalid = parsed.some((m) => m === null);
  const tenders = parsed.filter((m): m is Money => !!m && m.minor > 0).map((m) => ({ currency: m.currency, minor: m.minor }));
  const owed = party ? owedOn(party, ledger, currency) : 0;
  // The same conversion the posting rule uses (core `convert` at the current rate).
  const settled = rate ? tenders.reduce((a, t) => a + convert(t, currency, rate.rateE4).minor, 0) : null;
  const after = settled === null ? null : owed - settled;
  const blocked = !party ? 'chooseParty' : !rate ? 'noRate' : invalid ? 'badAmount' : tenders.length === 0 ? 'enterAmount' : currency === 'SYP' && owed === 0 ? 'noSypBalance' : null;

  const fill = (c: Cur, minor: number) => {
    const text = moneyInput({ currency: c, minor }, fmt);
    if (c === 'USD') {
      setUsd(text);
      setSyp('');
    } else {
      setSyp(text);
      setUsd('');
    }
  };
  const reset = () => {
    setUsd('');
    setSyp('');
    setNotes('');
  };
  const post = async (): Promise<SettlementResult> => {
    if (!party) throw new Error('no party');
    return withApproval((tok) =>
      call<SettlementResult>('vouchers.settlement', { input: { kind, partyId: party.id, ledger, balanceCurrency: currency, tenders, notes: notes || null }, approvalToken: tok.approvalToken ?? null }),
    );
  };
  return { kind, party, setParty, ledger, setLedger, currency, setCurrency, usd, setUsd, syp, setSyp, notes, setNotes, tenders, owed, owedOn: (c: Cur) => (party ? owedOn(party, ledger, c) : 0), settled, after, blocked, fill, reset, post };
}

export type SettlementState = ReturnType<typeof useSettlement>;

/** The form body. `fixedParty`: opened from a customer or supplier, so the party cannot change. */
export function SettlementFields({ s, fixedParty, onEnter }: { s: SettlementState; fixedParty?: boolean; onEnter?: () => void }) {
  const { t } = useTranslation();
  const { fmt, rate } = useApp();
  const [pick, setPick] = useState(false);
  const p = s.party;
  const m = (c: Cur, v: number) => money({ currency: c, minor: v }, fmt);
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // or this same Enter would answer a question posting may open
    onEnter?.();
  };
  // After "full balance" the cursor goes to the amount it filled in: Enter then posts instead of pressing the button again.
  const usdRef = useRef<HTMLInputElement>(null);
  const sypRef = useRef<HTMLInputElement>(null);
  const fill = (c: Cur, minor: number) => {
    s.fill(c, minor);
    setTimeout(() => (c === 'USD' ? usdRef : sypRef).current?.focus(), 0);
  };
  return (
    <div className="grid grid-cols-2 gap-4">
      {!fixedParty && <Field label={t('common.party')} className="col-span-2"><PickerButton icon="users" value={p?.nameAr} placeholder={t('vouchers.chooseParty')} onClick={() => setPick(true)} /></Field>}
      {p && (
        <div className="col-span-2 grid grid-cols-2 gap-2">
          {(['USD', 'SYP'] as const).map((c) => {
            const v = s.owedOn(c);
            const on = s.currency === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => s.setCurrency(c)}
                className={`rounded-xl border px-3.5 py-2.5 text-start transition ${on ? 'border-brand-300 bg-brand-50 ring-2 ring-brand-500/15' : 'border-ink-150 bg-white hover:border-ink-300'}`}
              >
                <div className="text-xs font-semibold text-ink-500">{s.kind === 'receipt' ? t('settle.owesUs') : t('settle.weOwe')} — {c === 'USD' ? t('common.usd') : t('common.syp')}</div>
                <div className={`num mt-0.5 text-start text-[19px] font-bold ${v > 0 ? 'text-ink-900' : 'text-ink-300'}`}>{m(c, v)}</div>
              </button>
            );
          })}
        </div>
      )}
      {!fixedParty && (
        <div className="col-span-2">
          <span className="label">{t('vouchers.ledger')}</span>
          <Segmented className="w-full" value={s.ledger} onChange={s.setLedger} options={[['receivable', t('parties.receivable')], ['payable', t('parties.payable')]]} />
        </div>
      )}
      <Field label={`${t('common.amount')} — ${t('common.usd')}`}><MoneyInput ref={usdRef} currency="USD" value={s.usd} onChange={s.setUsd} autoFocus={!!fixedParty && s.currency === 'USD'} onFocus={(e) => e.target.select()} onKeyDown={enter} /></Field>
      <Field label={`${t('common.amount')} — ${t('common.syp')}`}><MoneyInput ref={sypRef} currency="SYP" value={s.syp} onChange={s.setSyp} autoFocus={!!fixedParty && s.currency === 'SYP'} onFocus={(e) => e.target.select()} onKeyDown={enter} /></Field>
      {p && s.owed > 0 && (
        <div className="col-span-2 -mt-1 flex flex-wrap gap-1.5">
          <button type="button" className="btn btn-sm btn-soft" onClick={() => fill(s.currency, s.owed)}><Icon name="check" />{t('settle.full')} <span className="num">{m(s.currency, s.owed)}</span></button>
          {rate && s.currency === 'USD' && (
            <button type="button" className="btn btn-sm" onClick={() => fill('SYP', convert({ currency: 'USD', minor: s.owed }, 'SYP', rate.rateE4).minor)}>{t('settle.fullInSyp')} <span className="num">{m('SYP', convert({ currency: 'USD', minor: s.owed }, 'SYP', rate.rateE4).minor)}</span></button>
          )}
        </div>
      )}
      <Field label={t('common.notes')} className="col-span-2"><input className="input" value={s.notes} onChange={(e) => s.setNotes(e.target.value)} onKeyDown={enter} /></Field>
      {p && s.settled !== null && s.settled > 0 && s.after !== null && (
        <div className={`col-span-2 flex items-center justify-between gap-3 rounded-xl px-4 py-3 ${s.after < 0 ? 'bg-amber-50 text-amber-900' : 'bg-ink-50 text-ink-700'}`}>
          <span className="text-[13px]">{t('settle.settles')} <b className="num">{m(s.currency, s.settled)}</b></span>
          <span className="text-[13px]">
            {s.after < 0 ? t('settle.overpaid', { amount: m(s.currency, -s.after) }) : <>{t('settle.after')} <b className={`num text-[16px] ${s.after === 0 ? 'text-emerald-700' : 'text-ink-900'}`}>{m(s.currency, s.after)}</b></>}
          </span>
        </div>
      )}
      {pick && <PartyPicker kind={null} onClose={() => setPick(false)} onPick={(x) => { s.setParty(x); setPick(false); }} />}
    </div>
  );
}

/**
 * Receive from a customer / pay a supplier without leaving Customers & suppliers. Prints the
 * voucher as a receipt (with the balance left) when asked.
 */
export function SettlementDialog({ kind, party, onClose, onPosted }: { kind: Kind; party: PartyRow; onClose: () => void; onPosted: (r: SettlementResult) => void }) {
  const { t } = useTranslation();
  const { fmt, settings } = useApp();
  const toast = useToast();
  const errText = useErrorText();
  const s = useSettlement(kind, party);
  // The row the dialog was opened from may be older than the last voucher: read the balances again.
  useEffect(() => {
    void call<PartyRow>('parties.get', { id: party.id }).then(s.setParty).catch(() => undefined);
  }, [party.id]);
  const [print, setPrint] = useState(settings?.device.autoPrint !== false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const post = async () => {
    if (s.blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await s.post();
      toast(t('settle.posted', { number: r.number, amount: money(r.settled, fmt) }));
      if (r.exchangeGainUsd.minor) toast(`${t('vouchers.gain')}: ${money(r.exchangeGainUsd, fmt)}`, 'info');
      if (print) await call('print.document', { id: r.id, format: 'receipt', copy: false }).catch((e: unknown) => toast(t('sale.printFailed', { error: errText(e) }), 'error'));
      onPosted(r);
    } catch (e) {
      if (!(e instanceof Error && e.message === 'cancelled')) setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const title = kind === 'receipt' ? t('settle.receiveFrom', { name: party.nameAr }) : t('settle.payTo', { name: party.nameAr });
  const reason: ReactNode = s.blocked ? t(`settle.why.${s.blocked}`) : null;
  return (
    <Dialog
      title={title}
      subtitle={<span className="num">{party.code}</span>}
      icon={kind === 'receipt' ? 'arrowIn' : 'arrowOut'}
      size="md"
      onClose={onClose}
      footer={
        <>
          <span className="me-auto"><Check label={t('settle.printReceipt')} checked={print} onChange={setPrint} /></span>
          {reason && <span className="text-xs text-ink-500">{reason}</span>}
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary min-w-36" disabled={!!s.blocked || busy} onClick={() => void post()}>
            <Icon name="check" />
            {kind === 'receipt' ? t('settle.receive') : t('settle.pay')}
            <kbd className="ms-1 rounded border border-white/30 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">Enter</kbd>
          </button>
        </>
      }
    >
      <SettlementFields s={s} fixedParty onEnter={() => void post()} />
      {error && <div className="mt-4"><Callout tone="red">{error}</Callout></div>}
    </Dialog>
  );
}
