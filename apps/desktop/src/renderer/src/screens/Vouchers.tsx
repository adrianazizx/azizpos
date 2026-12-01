import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { dateTime, money, parseAmount } from '../lib/format';
import { Field, Tabs, useAction, useWithApproval } from '../components/ui';
import { PartyPicker, type PartyRow } from '../components/pickers';

type Tab = 'receipt' | 'payment' | 'expense' | 'transfer' | 'exchange' | 'journal' | 'opening' | 'books';
interface Box {
  id: string;
  nameAr: string;
  currency: 'USD' | 'SYP';
  kind: string;
  accountId: string;
  balance: { amount: number; usd: number };
}
interface Account {
  id: string;
  code: string;
  nameAr: string;
  isGroup: boolean;
  role: string | null;
}

export function Vouchers() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('receipt');
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const reload = () => {
    void call<Box[]>('books.cashBoxes').then(setBoxes);
    void call<Account[]>('books.accounts').then(setAccounts);
  };
  useEffect(reload, []);
  return (
    <div className="max-w-5xl">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[['receipt', t('vouchers.receipt')], ['payment', t('vouchers.payment')], ['expense', t('vouchers.expense')], ['transfer', t('vouchers.transfer')], ['exchange', t('vouchers.exchange')], ['journal', t('vouchers.journal')], ['opening', t('vouchers.opening')], ['books', t('settings.books')]]}
      />
      {(tab === 'receipt' || tab === 'payment') && <Settlement kind={tab} onDone={reload} />}
      {tab === 'expense' && <Expense onDone={reload} />}
      {tab === 'transfer' && <BoxTransfer boxes={boxes} exchange={false} onDone={reload} />}
      {tab === 'exchange' && <BoxTransfer boxes={boxes} exchange onDone={reload} />}
      {tab === 'journal' && <Journal accounts={accounts} />}
      {tab === 'opening' && <Opening boxes={boxes} />}
      {tab === 'books' && <Books />}
    </div>
  );
}

function TenderFields({ usd, syp, setUsd, setSyp }: { usd: string; syp: string; setUsd: (v: string) => void; setSyp: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={`${t('common.amount')} USD`}><input className="input num" value={usd} onChange={(e) => setUsd(e.target.value)} /></Field>
      <Field label={`${t('common.amount')} SYP`}><input className="input num" value={syp} onChange={(e) => setSyp(e.target.value)} /></Field>
    </>
  );
}

function useTenders() {
  const { fmt } = useApp();
  const [usd, setUsd] = useState('');
  const [syp, setSyp] = useState('');
  const tenders = () => [parseAmount(usd, 'USD', fmt), parseAmount(syp, 'SYP', fmt)].filter((m) => m && m.minor > 0) as { currency: 'USD' | 'SYP'; minor: number }[];
  return { usd, syp, setUsd, setSyp, tenders, reset: () => { setUsd(''); setSyp(''); } };
}

function Settlement({ kind, onDone }: { kind: 'receipt' | 'payment'; onDone: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [party, setParty] = useState<PartyRow | null>(null);
  const [pick, setPick] = useState(false);
  const [ledger, setLedger] = useState<'receivable' | 'payable'>(kind === 'receipt' ? 'receivable' : 'payable');
  const [balanceCurrency, setBalanceCurrency] = useState<'USD' | 'SYP'>('USD');
  const tn = useTenders();
  const [notes, setNotes] = useState('');
  return (
    <div className="card grid grid-cols-3 gap-3">
      <Field label={t('common.party')}><button className="input text-start" onClick={() => setPick(true)}>{party?.nameAr ?? '—'}</button></Field>
      <Field label={t('vouchers.ledger')}>
        <select className="input" value={ledger} onChange={(e) => setLedger(e.target.value as typeof ledger)}><option value="receivable">{t('parties.receivable')}</option><option value="payable">{t('parties.payable')}</option></select>
      </Field>
      <Field label={t('vouchers.balanceCurrency')}>
        <select className="input" value={balanceCurrency} onChange={(e) => setBalanceCurrency(e.target.value as 'USD' | 'SYP')}><option value="USD">USD</option><option value="SYP">SYP</option></select>
      </Field>
      {party && (
        <div className="col-span-3 flex gap-4 text-sm text-slate-600">
          {party.balances.map((b, i) => <span key={i}>{t(`parties.${b.ledger}`)}: <b className="num">{money({ currency: b.currency, minor: b.amount }, fmt)}</b></span>)}
        </div>
      )}
      <TenderFields {...tn} />
      <Field label={t('common.notes')}><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="col-span-3 flex justify-end">
        <button
          className="btn btn-primary"
          disabled={!party}
          onClick={() =>
            void act(async () => {
              const r = await withApproval((tok) => call<{ number: string; exchangeGainUsd: { currency: 'USD'; minor: number } }>('vouchers.settlement', { input: { kind, partyId: party?.id, ledger, balanceCurrency, tenders: tn.tenders(), notes: notes || null }, approvalToken: tok.approvalToken ?? null }));
              tn.reset();
              onDone();
              if (r.exchangeGainUsd.minor) alert(`${t('vouchers.gain')}: ${money(r.exchangeGainUsd, fmt)}`);
            }, t('common.saved'))
          }
        >
          {t('vouchers.post')}
        </button>
      </div>
      {pick && <PartyPicker kind={null} onClose={() => setPick(false)} onPick={(p) => { setParty(p); setPick(false); }} />}
    </div>
  );
}

function Expense({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'SYP'>('SYP');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  useEffect(() => void call<Account[]>('books.expenseAccounts').then(setAccounts), []);
  const post = () => act(async () => {
    const m = parseAmount(amount, currency, fmt);
    if (!m || m.minor <= 0) return;
    await withApproval((tok) => call('vouchers.expense', { input: { lines: [{ accountId, amount: m, memo: memo || null }], tenders: [m] }, approvalToken: tok.approvalToken ?? null }));
    setAmount('');
    setMemo('');
    onDone();
  }, t('common.saved'));
  return (
    <div className="card grid grid-cols-4 gap-3">
      <Field label={t('vouchers.account')}>
        <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="" />{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.nameAr}</option>)}</select>
      </Field>
      <Field label={t('common.currency')}><select className="input" value={currency} onChange={(e) => setCurrency(e.target.value as 'USD' | 'SYP')}><option value="SYP">SYP</option><option value="USD">USD</option></select></Field>
      <Field label={t('common.amount')}><input className="input num" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label={t('common.notes')}><input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} /></Field>
      <div className="col-span-4 flex justify-end"><button className="btn btn-primary" disabled={!accountId} onClick={() => void post()}>{t('vouchers.post')}</button></div>
    </div>
  );
}

function BoxTransfer({ boxes, exchange, onDone }: { boxes: Box[]; exchange: boolean; onDone: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [give, setGive] = useState('');
  const [receive, setReceive] = useState('');
  const fromBox = boxes.find((b) => b.id === from);
  const toBox = boxes.find((b) => b.id === to);
  const post = () => act(async () => {
    if (!fromBox || !toBox) return;
    const out = parseAmount(give, fromBox.currency, fmt);
    if (!out) return;
    if (exchange) {
      const inn = parseAmount(receive, toBox.currency, fmt);
      if (!inn) return;
      await call('vouchers.exchange', { fromBoxId: from, out, toBoxId: to, in: inn });
    } else await call('vouchers.cashTransfer', { fromBoxId: from, toBoxId: to, amount: out });
    setGive('');
    setReceive('');
    onDone();
  }, t('common.saved'));
  const opt = (b: Box) => <option key={b.id} value={b.id}>{b.nameAr} ({money({ currency: b.currency, minor: b.balance.amount }, fmt)})</option>;
  return (
    <div className="card grid grid-cols-2 gap-3">
      <Field label={t('vouchers.fromBox')}><select className="input" value={from} onChange={(e) => setFrom(e.target.value)}><option value="" />{boxes.map(opt)}</select></Field>
      <Field label={t('vouchers.toBox')}><select className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="" />{boxes.filter((b) => (exchange ? b.currency !== fromBox?.currency : b.currency === fromBox?.currency && b.id !== from)).map(opt)}</select></Field>
      <Field label={exchange ? t('vouchers.give') : t('common.amount')}><input className="input num" value={give} onChange={(e) => setGive(e.target.value)} /></Field>
      {exchange && <Field label={t('vouchers.receive')}><input className="input num" value={receive} onChange={(e) => setReceive(e.target.value)} /></Field>}
      <div className="col-span-2 flex justify-end"><button className="btn btn-primary" disabled={!from || !to} onClick={() => void post()}>{t('vouchers.post')}</button></div>
    </div>
  );
}

function Journal({ accounts }: { accounts: Account[] }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const blank = { accountId: '', currency: 'USD' as 'USD' | 'SYP', debit: '', credit: '', memo: '' };
  const [lines, setLines] = useState([blank, blank]);
  const [notes, setNotes] = useState('');
  const set = (i: number, p: Partial<typeof blank>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const post = () => act(async () => {
    const out = lines
      .filter((l) => l.accountId)
      .map((l) => {
        const d = parseAmount(l.debit, l.currency, fmt)?.minor ?? 0;
        const c = parseAmount(l.credit, l.currency, fmt)?.minor ?? 0;
        return { accountId: l.accountId, currency: l.currency, amount: d - c, memo: l.memo || null };
      });
    await call('vouchers.journal', { lines: out, notes: notes || null });
    setLines([blank, blank]);
  }, t('common.saved'));
  return (
    <div className="card space-y-2">
      <table className="tbl">
        <thead><tr><th>{t('vouchers.account')}</th><th>{t('common.currency')}</th><th>{t('vouchers.debit')}</th><th>{t('vouchers.credit')}</th><th>{t('common.notes')}</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><select className="input py-0.5" value={l.accountId} onChange={(e) => set(i, { accountId: e.target.value })}><option value="" />{accounts.filter((a) => !a.isGroup).map((a) => <option key={a.id} value={a.id}>{a.code} — {a.nameAr}</option>)}</select></td>
              <td><select className="input py-0.5" value={l.currency} onChange={(e) => set(i, { currency: e.target.value as 'USD' | 'SYP' })}><option value="USD">USD</option><option value="SYP">SYP</option></select></td>
              <td><input className="input num py-0.5" value={l.debit} onChange={(e) => set(i, { debit: e.target.value })} /></td>
              <td><input className="input num py-0.5" value={l.credit} onChange={(e) => set(i, { credit: e.target.value })} /></td>
              <td><input className="input py-0.5" value={l.memo} onChange={(e) => set(i, { memo: e.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-2">
        <button className="btn" onClick={() => setLines([...lines, blank])}>{t('vouchers.addLine')}</button>
        <input className="input" placeholder={t('common.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button className="btn btn-primary" onClick={() => void post()}>{t('vouchers.post')}</button>
      </div>
    </div>
  );
}

function Opening({ boxes }: { boxes: Box[] }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [rows, setRows] = useState<{ kind: 'receivable' | 'payable' | 'cash'; party: PartyRow | null; boxId: string; currency: 'USD' | 'SYP'; amount: string }[]>([]);
  const [pickFor, setPickFor] = useState<number | null>(null);
  const post = () => act(async () => {
    await call('vouchers.openingBalances', {
      lines: rows.map((r) => ({ kind: r.kind, partyId: r.party?.id ?? null, cashBoxId: r.kind === 'cash' ? r.boxId : null, currency: r.kind === 'cash' ? (boxes.find((b) => b.id === r.boxId)?.currency ?? r.currency) : r.currency, amount: parseAmount(r.amount, r.currency, fmt)?.minor ?? 0 })),
    });
    setRows([]);
  }, t('common.saved'));
  const set = (i: number, p: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="card space-y-2">
      <table className="tbl">
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td><select className="input py-0.5" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as typeof r.kind })}><option value="receivable">{t('parties.receivable')}</option><option value="payable">{t('parties.payable')}</option><option value="cash">{t('common.cashBox')}</option></select></td>
              <td>{r.kind === 'cash' ? <select className="input py-0.5" value={r.boxId} onChange={(e) => set(i, { boxId: e.target.value, currency: boxes.find((b) => b.id === e.target.value)?.currency ?? 'USD' })}><option value="" />{boxes.map((b) => <option key={b.id} value={b.id}>{b.nameAr}</option>)}</select> : <button className="input py-0.5 text-start" onClick={() => setPickFor(i)}>{r.party?.nameAr ?? '—'}</button>}</td>
              <td><select className="input py-0.5" value={r.currency} disabled={r.kind === 'cash'} onChange={(e) => set(i, { currency: e.target.value as 'USD' | 'SYP' })}><option value="USD">USD</option><option value="SYP">SYP</option></select></td>
              <td><input className="input num py-0.5" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-2">
        <button className="btn" onClick={() => setRows([...rows, { kind: 'receivable', party: null, boxId: '', currency: 'USD', amount: '' }])}>{t('vouchers.addLine')}</button>
        <button className="btn btn-primary" disabled={!rows.length} onClick={() => void post()}>{t('vouchers.post')}</button>
      </div>
      {pickFor !== null && <PartyPicker kind={null} onClose={() => setPickFor(null)} onPick={(p) => { set(pickFor, { party: p }); setPickFor(null); }} />}
    </div>
  );
}

function Books() {
  const { t } = useTranslation();
  const { fmt, settings, refresh } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [unrealised, setUnrealised] = useState<{ totalGainUsd: number; targets: { name: string; gainUsd: number }[] } | null>(null);
  const [lockDate, setLockDate] = useState('');
  const current = settings?.shop['books.lockDate'] as number | null | undefined;
  useEffect(() => void call<NonNullable<typeof unrealised>>('books.unrealised', {}).then(setUnrealised).catch(() => undefined), []);
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="card space-y-2">
        <h3 className="font-semibold">{t('vouchers.unrealised')}</h3>
        {unrealised && (
          <>
            <table className="tbl"><tbody>{unrealised.targets.map((x, i) => <tr key={i}><td>{x.name}</td><td className="num text-end">{money({ currency: 'USD', minor: x.gainUsd }, fmt)}</td></tr>)}</tbody></table>
            <div className="font-semibold">{t('common.total')}: <span className="num">{money({ currency: 'USD', minor: unrealised.totalGainUsd }, fmt)}</span></div>
          </>
        )}
        <button className="btn btn-primary" onClick={() => void act(async () => { await withApproval((tok) => call('books.revalue', { approvalToken: tok.approvalToken ?? null })); setUnrealised(await call('books.unrealised', {})); }, t('common.done'))}>{t('vouchers.revalue')}</button>
      </div>
      <div className="card space-y-2">
        <h3 className="font-semibold">{t('vouchers.lockDate')}</h3>
        <p className="text-sm">{current ? dateTime(current, fmt.lang) : t('common.none')}</p>
        <input className="input" type="date" value={lockDate} onChange={(e) => setLockDate(e.target.value)} />
        <div className="flex gap-2">
          <button className="btn" onClick={() => void act(async () => { await withApproval((tok) => call('books.lockDate', { lockDate: lockDate ? new Date(`${lockDate}T23:59:59`).getTime() : null, approvalToken: tok.approvalToken ?? null })); await refresh(); }, t('common.saved'))}>{t('common.save')}</button>
          <button className="btn btn-danger" disabled={!lockDate} onClick={() => void act(async () => { await withApproval((tok) => call('books.yearEnd', { yearEndDate: new Date(`${lockDate}T23:59:59`).getTime(), approvalToken: tok.approvalToken ?? null })); await refresh(); }, t('common.done'))}>{t('vouchers.yearEnd')}</button>
        </div>
      </div>
    </div>
  );
}
