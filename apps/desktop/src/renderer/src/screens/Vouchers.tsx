import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { dateTime, money, parseAmount } from '../lib/format';
import { Badge, Callout, Empty, Field, MoneyInput, Section, Segmented, SideNav, useAction, useConfirm, useToast, useWithApproval } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { PartyPicker, type PartyRow } from '../components/pickers';
import { SettlementFields, useSettlement } from '../components/settlement';
import { DocumentDialog } from './DocumentDialog';
import type { RecentVoucher } from '../../../shared/documents';

type Tab = 'receipt' | 'payment' | 'expense' | 'transfer' | 'exchange' | 'journal' | 'opening' | 'books';
interface Box {
  id: string;
  nameAr: string;
  currency: 'USD' | 'SYP';
  kind: string;
  deviceId: string | null;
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

const ICONS: Record<Tab, IconName> = { receipt: 'arrowIn', payment: 'arrowOut', expense: 'receipt', transfer: 'exchange', exchange: 'coins', journal: 'book', opening: 'package', books: 'lock' };

/**
 * Ask before money leaves a box that does not hold it (T84): the drawer then shows a minus nobody can count.
 * A question, not a refusal: the paper money may be there and an earlier entry missing.
 */
function useBoxCheck(boxes: readonly Box[]) {
  const { t } = useTranslation();
  const { fmt, info } = useApp();
  const confirm = useConfirm();
  return async (out: readonly { currency: 'USD' | 'SYP'; minor: number }[], boxId?: string): Promise<boolean> => {
    const short = out.flatMap((m) => {
      const b = boxes.find((x) => (boxId ? x.id === boxId : x.kind === 'till' && x.deviceId === info?.identity?.deviceId && x.currency === m.currency));
      return b && m.minor > b.balance.amount ? [{ b, m }] : [];
    });
    if (short.length === 0) return true;
    const what = short.map(({ b, m }) => t('vouchers.shortLine', { box: b.nameAr, has: money({ currency: b.currency, minor: b.balance.amount }, fmt), pay: money(m, fmt) })).join('\n');
    return confirm({ title: t('vouchers.shortTitle'), body: <><p className="whitespace-pre-line">{what}</p><p className="mt-2 text-ink-500">{t('vouchers.shortHint')}</p></>, confirmLabel: t('vouchers.shortYes'), focusCancel: true });
  };
}

export function Vouchers() {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const [tab, setTab] = useState<Tab>('receipt');
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [recent, setRecent] = useState<RecentVoucher[]>([]);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const reload = () => {
    void call<RecentVoucher[]>('vouchers.recent').then(setRecent).catch(() => undefined);
    void call<Box[]>('books.cashBoxes').then(setBoxes);
    void call<Account[]>('books.accounts').then(setAccounts);
  };
  useEffect(reload, []);
  const item = (key: Tab, label: string, hint: string) => ({ key, label, hint, icon: ICONS[key] });
  const titles: Record<Tab, [string, string]> = {
    receipt: [t('vouchers.receipt'), t('vouchers.receiptHint')],
    payment: [t('vouchers.payment'), t('vouchers.paymentHint')],
    expense: [t('vouchers.expense'), t('vouchers.expenseHint')],
    transfer: [t('vouchers.transfer'), t('vouchers.transferHint')],
    exchange: [t('vouchers.exchange'), t('vouchers.exchangeHint')],
    journal: [t('vouchers.journal'), t('vouchers.journalHint')],
    opening: [t('vouchers.opening'), t('vouchers.openingHint')],
    books: [t('settings.books'), t('vouchers.booksHint')],
  };
  const [title, sub] = titles[tab];
  return (
    <div className="mx-auto grid max-w-7xl grid-cols-[264px_minmax(0,1fr)] items-start gap-6">
      <SideNav
        value={tab}
        onChange={setTab}
        groups={[
          { title: t('vouchers.groupPayments'), items: [item('receipt', ...titles.receipt), item('payment', ...titles.payment), item('expense', ...titles.expense)] },
          { title: t('vouchers.groupCash'), items: [item('transfer', ...titles.transfer), item('exchange', ...titles.exchange)] },
          { title: t('vouchers.groupAdvanced'), items: [item('journal', ...titles.journal), item('opening', ...titles.opening), item('books', ...titles.books)] },
        ]}
      />
      <div className="min-w-0 space-y-5">
        {boxes.length > 0 && (
          <div>
            <div className="mb-2 text-xs font-semibold text-ink-500">{t('vouchers.boxes')}</div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
              {boxes.map((b) => (
                <div key={b.id} className="rounded-xl border border-ink-150 bg-white px-4 py-3 shadow-card">
                  <div className="flex items-center gap-2 text-xs font-semibold text-ink-500"><Icon name="wallet" className="size-3.5" />{b.nameAr}</div>
                  <div className="num mt-1 text-start text-[18px] font-bold">{money({ currency: b.currency, minor: b.balance.amount }, fmt)}</div>
                </div>
              ))}
            </div>
          </div>
        )}
        <Section title={title} sub={sub} icon={ICONS[tab]}>
          {(tab === 'receipt' || tab === 'payment') && <Settlement key={tab} kind={tab} boxes={boxes} onDone={reload} />}
          {tab === 'expense' && <Expense boxes={boxes} onDone={reload} />}
          {tab === 'transfer' && <BoxTransfer key="t" boxes={boxes} exchange={false} onDone={reload} />}
          {tab === 'exchange' && <BoxTransfer key="x" boxes={boxes} exchange onDone={reload} />}
          {tab === 'journal' && <Journal accounts={accounts} onDone={reload} />}
          {tab === 'opening' && <Opening boxes={boxes} onDone={reload} />}
          {tab === 'books' && <Books />}
        </Section>
        {tab !== 'books' && (
          <Section flush icon="clock" title={t('vouchers.recent')} sub={t('vouchers.recentHint')}>
            {recent.length === 0 ? <Empty icon="receipt" text={t('common.none')} /> : (
              <div className="max-h-96 overflow-auto" data-testid="recent-vouchers">
                <table className="tbl">
                  <thead><tr><th>{t('common.date')}</th><th>{t('common.type')}</th><th>{t('vouchers.about')}</th><th className="text-end">{t('common.amount')}</th><th>{t('common.user')}</th></tr></thead>
                  <tbody>
                    {recent.map((r) => (
                      <tr key={r.id} className={`row-link ${r.returnsCount > 0 ? 'text-ink-400 [&_.amt]:line-through' : ''}`} tabIndex={0} title={t('documents.view.open')} onClick={() => setOpenDoc(r.id)} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && setOpenDoc(r.id)}>
                        <td className="whitespace-nowrap text-ink-600">{dateTime(r.date, fmt.lang)}</td>
                        <td><span className="inline-flex flex-wrap items-center gap-1"><Badge>{t(`documents.types.${r.type}`)}</Badge>{r.originalNumber && <Badge tone="amber" icon="undo">{t('vouchers.reversalOf', { number: r.originalNumber })}</Badge>}{r.returnsCount > 0 && <Badge tone="red">{t('vouchers.reversed')}</Badge>}</span><div className="num text-xs text-ink-500">{r.number}</div></td>
                        <td><div className="font-semibold text-ink-900">{r.about}</div>{r.notes && <div className="text-xs text-ink-500">{r.notes}</div>}</td>
                        <td className="amt num text-end font-semibold">{r.total ? money({ currency: r.currency, minor: r.total }, fmt) : ''}</td>
                        <td className="text-ink-600">{r.userName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        )}
        {openDoc && <DocumentDialog documentId={openDoc} onClose={() => setOpenDoc(null)} onChanged={reload} />}
      </div>
    </div>
  );
}

/** The form's Post button; when it is disabled, `reason` says what is missing. */
function PostButton({ disabled, onClick, reason }: { disabled?: boolean; onClick: () => void; reason?: string }) {
  const { t } = useTranslation();
  return (
    <div className="col-span-full flex items-center justify-end gap-3 border-t border-ink-100 pt-4">
      {disabled && reason && <span className="text-xs text-ink-500">{reason}</span>}
      <button className="btn btn-primary min-w-36" disabled={disabled} onClick={onClick}><Icon name="check" />{t('vouchers.post')}</button>
    </div>
  );
}

/** Receipt / payment voucher for any party; the same form opens from a customer's or supplier's row. */
function Settlement({ kind, boxes, onDone }: { kind: 'receipt' | 'payment'; boxes: readonly Box[]; onDone: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const toast = useToast();
  const s = useSettlement(kind, null);
  const enough = useBoxCheck(boxes);
  const post = () =>
    void act(async () => {
      if (s.blocked) return;
      if (kind === 'payment' && !(await enough(s.tenders))) throw new Error('cancelled');
      const r = await s.post();
      s.reset();
      onDone();
      if (r.exchangeGainUsd.minor) toast(`${t('vouchers.gain')}: ${money(r.exchangeGainUsd, fmt)}`, 'info');
    }, t('common.saved'));
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="col-span-2"><SettlementFields s={s} onEnter={post} /></div>
      <PostButton disabled={!!s.blocked} reason={s.blocked ? t(`settle.why.${s.blocked}`) : undefined} onClick={post} />
    </div>
  );
}

function Expense({ boxes, onDone }: { boxes: readonly Box[]; onDone: () => void }) {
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
  const enough = useBoxCheck(boxes);
  const m = parseAmount(amount, currency, fmt);
  const missing = !accountId ? t('why.chooseAccount') : !m || m.minor <= 0 ? t('settle.why.enterAmount') : null;
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // or this same Enter would answer the question post() may open
    void post();
  };
  const post = () => act(async () => {
    if (missing || !m) return;
    if (!(await enough([m]))) throw new Error('cancelled');
    await withApproval((tok) => call('vouchers.expense', { input: { lines: [{ accountId, amount: m, memo: memo || null }], tenders: [m] }, approvalToken: tok.approvalToken ?? null }));
    setAmount('');
    setMemo('');
    onDone();
  }, t('common.saved'));
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field label={t('vouchers.account')} className="col-span-2">
        <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">{t('vouchers.chooseAccount')}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.nameAr}</option>)}</select>
      </Field>
      <div>
        <span className="label">{t('common.currency')}</span>
        <Segmented className="w-full" value={currency} onChange={setCurrency} options={[['SYP', t('common.syp')], ['USD', t('common.usd')]]} />
      </div>
      <Field label={t('common.amount')}><MoneyInput currency={currency} value={amount} onChange={setAmount} onKeyDown={enter} /></Field>
      <Field label={t('common.notes')} className="col-span-2"><input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} onKeyDown={enter} /></Field>
      <PostButton disabled={!!missing} reason={missing ?? undefined} onClick={() => void post()} />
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
  const enough = useBoxCheck(boxes);
  const fromBox = boxes.find((b) => b.id === from);
  const toBox = boxes.find((b) => b.id === to);
  const post = () => act(async () => {
    if (!fromBox || !toBox) return;
    const out = parseAmount(give, fromBox.currency, fmt);
    if (!out || out.minor <= 0) return;
    if (!(await enough([out], fromBox.id))) throw new Error('cancelled');
    if (exchange) {
      const inn = parseAmount(receive, toBox.currency, fmt);
      if (!inn) return;
      await call('vouchers.exchange', { fromBoxId: from, out, toBoxId: to, in: inn });
    } else await call('vouchers.cashTransfer', { fromBoxId: from, toBoxId: to, amount: out });
    setGive('');
    setReceive('');
    onDone();
  }, t('common.saved'));
  const opt = (b: Box) => <option key={b.id} value={b.id}>{b.nameAr} — {money({ currency: b.currency, minor: b.balance.amount }, fmt)}</option>;
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field label={t('vouchers.fromBox')}><select className="input" value={from} onChange={(e) => setFrom(e.target.value)}><option value="" />{boxes.map(opt)}</select></Field>
      <Field label={t('vouchers.toBox')}><select className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="" />{boxes.filter((b) => (exchange ? b.currency !== fromBox?.currency : b.currency === fromBox?.currency && b.id !== from)).map(opt)}</select></Field>
      <Field label={exchange ? t('vouchers.give') : t('common.amount')}><MoneyInput currency={fromBox?.currency ?? 'USD'} value={give} onChange={setGive} /></Field>
      {exchange && <Field label={t('vouchers.receive')}><MoneyInput currency={toBox?.currency ?? 'SYP'} value={receive} onChange={setReceive} /></Field>}
      <PostButton disabled={!from || !to} reason={t('why.chooseBoxes')} onClick={() => void post()} />
    </div>
  );
}

function Journal({ accounts, onDone }: { accounts: Account[]; onDone: () => void }) {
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
    onDone();
  }, t('common.saved'));
  return (
    <div className="space-y-4">
      <div className="card-flush">
        <table className="tbl">
          <thead><tr><th>{t('vouchers.account')}</th><th className="w-28">{t('common.currency')}</th><th className="w-36">{t('vouchers.debit')}</th><th className="w-36">{t('vouchers.credit')}</th><th>{t('common.notes')}</th><th className="w-12" /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="group">
                <td><select className="input input-sm" value={l.accountId} onChange={(e) => set(i, { accountId: e.target.value })}><option value="" />{accounts.filter((a) => !a.isGroup).map((a) => <option key={a.id} value={a.id}>{a.code} — {a.nameAr}</option>)}</select></td>
                <td><select className="input input-sm" value={l.currency} onChange={(e) => set(i, { currency: e.target.value as 'USD' | 'SYP' })}><option value="USD">USD</option><option value="SYP">SYP</option></select></td>
                <td><input className="input input-sm num text-center" value={l.debit} onChange={(e) => set(i, { debit: e.target.value })} /></td>
                <td><input className="input input-sm num text-center" value={l.credit} onChange={(e) => set(i, { credit: e.target.value })} /></td>
                <td><input className="input input-sm" value={l.memo} onChange={(e) => set(i, { memo: e.target.value })} /></td>
                <td>{lines.length > 2 && <button className="btn btn-ghost btn-sm btn-icon opacity-0 group-hover:opacity-100 hover:!text-red-600" aria-label={t('common.delete')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Icon name="trash" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">
        <button className="btn" onClick={() => setLines([...lines, blank])}><Icon name="plus" />{t('vouchers.addLine')}</button>
        <input className="input flex-1" placeholder={t('common.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button className="btn btn-primary min-w-36" onClick={() => void post()}><Icon name="check" />{t('vouchers.post')}</button>
      </div>
    </div>
  );
}

function Opening({ boxes, onDone }: { boxes: Box[]; onDone: () => void }) {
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
    onDone();
  }, t('common.saved'));
  const set = (i: number, p: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="space-y-4">
      {rows.length === 0 ? <Empty icon="package" text={t('common.none')} /> : (
        <div className="card-flush">
          <table className="tbl">
            <thead><tr><th className="w-40">{t('common.type')}</th><th>{t('common.party')} / {t('common.cashBox')}</th><th className="w-28">{t('common.currency')}</th><th className="w-40">{t('common.amount')}</th><th className="w-12" /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="group">
                  <td><select className="input input-sm" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as typeof r.kind })}><option value="receivable">{t('parties.receivable')}</option><option value="payable">{t('parties.payable')}</option><option value="cash">{t('common.cashBox')}</option></select></td>
                  <td>{r.kind === 'cash' ? <select className="input input-sm" value={r.boxId} onChange={(e) => set(i, { boxId: e.target.value, currency: boxes.find((b) => b.id === e.target.value)?.currency ?? 'USD' })}><option value="" />{boxes.map((b) => <option key={b.id} value={b.id}>{b.nameAr}</option>)}</select> : <button className="input input-sm flex items-center gap-2 text-start" onClick={() => setPickFor(i)}><Icon name="users" className="size-3.5 text-ink-400" /><span className={r.party ? '' : 'text-ink-400'}>{r.party?.nameAr ?? t('vouchers.chooseParty')}</span></button>}</td>
                  <td><select className="input input-sm" value={r.currency} disabled={r.kind === 'cash'} onChange={(e) => set(i, { currency: e.target.value as 'USD' | 'SYP' })}><option value="USD">USD</option><option value="SYP">SYP</option></select></td>
                  <td><input className="input input-sm num text-center" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} /></td>
                  <td><button className="btn btn-ghost btn-sm btn-icon opacity-0 group-hover:opacity-100 hover:!text-red-600" aria-label={t('common.delete')} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Icon name="trash" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex gap-2">
        <button className="btn" onClick={() => setRows([...rows, { kind: 'receivable', party: null, boxId: '', currency: 'USD', amount: '' }])}><Icon name="plus" />{t('vouchers.addLine')}</button>
        {!rows.length && <span className="ms-auto self-center text-xs text-ink-500">{t('why.addLine')}</span>}
        <button className={`btn btn-primary min-w-36 ${rows.length ? 'ms-auto' : ''}`} disabled={!rows.length} onClick={() => void post()}><Icon name="check" />{t('vouchers.post')}</button>
      </div>
      {pickFor !== null && <PartyPicker kind={null} onClose={() => setPickFor(null)} onPick={(p) => { set(pickFor, { party: p }); setPickFor(null); }} />}
    </div>
  );
}

function Books() {
  const { t } = useTranslation();
  const { fmt, settings, refresh } = useApp();
  const act = useAction();
  const confirm = useConfirm();
  const withApproval = useWithApproval();
  const [unrealised, setUnrealised] = useState<{ totalGainUsd: number; targets: { name: string; gainUsd: number }[] } | null>(null);
  const [lockDate, setLockDate] = useState('');
  const current = settings?.shop['books.lockDate'] as number | null | undefined;
  useEffect(() => void call<NonNullable<typeof unrealised>>('books.unrealised', {}).then(setUnrealised).catch(() => undefined), []);
  return (
    <div className="grid grid-cols-2 gap-5">
      <div className="space-y-3">
        <h4 className="text-[13px] font-bold text-ink-700">{t('vouchers.unrealised')}</h4>
        {unrealised && (
          <div className="card-flush">
            <table className="tbl">
              <tbody>{unrealised.targets.map((x, i) => <tr key={i}><td>{x.name}</td><td className="num text-end">{money({ currency: 'USD', minor: x.gainUsd }, fmt)}</td></tr>)}</tbody>
              <tfoot><tr><td>{t('common.total')}</td><td className="num text-end">{money({ currency: 'USD', minor: unrealised.totalGainUsd }, fmt)}</td></tr></tfoot>
            </table>
          </div>
        )}
        <button className="btn btn-primary" onClick={() => void act(async () => { await withApproval((tok) => call('books.revalue', { approvalToken: tok.approvalToken ?? null })); setUnrealised(await call('books.unrealised', {})); }, t('common.done'))}><Icon name="refresh" />{t('vouchers.revalue')}</button>
      </div>
      <div className="space-y-3">
        <h4 className="text-[13px] font-bold text-ink-700">{t('vouchers.lockDate')}</h4>
        <Callout tone="blue" icon="lock">{current ? dateTime(current, fmt.lang) : t('common.none')}</Callout>
        <input className="input" type="date" value={lockDate} onChange={(e) => setLockDate(e.target.value)} />
        <div className="flex gap-2">
          <button className="btn" onClick={() => void act(async () => { await withApproval((tok) => call('books.lockDate', { lockDate: lockDate ? new Date(`${lockDate}T23:59:59`).getTime() : null, approvalToken: tok.approvalToken ?? null })); await refresh(); }, t('common.saved'))}><Icon name="lock" />{t('common.save')}</button>
          <button className="btn btn-danger" disabled={!lockDate} onClick={() => void act(async () => { if (!(await confirm({ title: t('vouchers.yearEnd'), body: t('vouchers.yearEndConfirm', { date: dateTime(new Date(`${lockDate}T23:59:59`).getTime(), fmt.lang) }), confirmLabel: t('vouchers.yearEnd'), danger: true }))) return; await withApproval((tok) => call('books.yearEnd', { yearEndDate: new Date(`${lockDate}T23:59:59`).getTime(), approvalToken: tok.approvalToken ?? null })); await refresh(); }, t('common.done'))}>{t('vouchers.yearEnd')}</button>
          {!lockDate && <span className="self-center text-xs text-ink-500">{t('why.chooseDate')}</span>}
        </div>
      </div>
    </div>
  );
}
