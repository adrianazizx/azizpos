import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { useOpenParty } from '../nav';
import { dateTime, money, moneyInput, parseAmount } from '../lib/format';
import { Dialog, Empty, Field, MoneyInput, SearchInput, Segmented, SortTh, Toolbar, initials, sortRows, useAction, type SortState } from '../components/ui';
import { Icon } from '../components/icons';
import { partyBalance, type PartyRow } from '../components/pickers';
import { SettlementDialog, owedOn } from '../components/settlement';
import { DocumentDialog } from './DocumentDialog';
import type { PartyDetails } from '../../../shared/parties';

export function Parties() {
  const { t } = useTranslation();
  const { fmt, can } = useApp();
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<PartyRow[]>([]);
  const [editing, setEditing] = useState<PartyRow | 'new' | null>(null);
  const openParty = useOpenParty();
  /** Receive from a customer / pay a supplier from here (DECISIONS T61). */
  const [settle, setSettle] = useState<{ party: PartyRow; kind: 'receipt' | 'payment' } | null>(null);
  const canSettle = can('voucher.post') || can('sale.create');
  const [owing, setOwing] = useState<'all' | 'balance'>('all');
  const [sort, setSort] = useState<SortState<'name' | 'USD' | 'SYP'> | null>(null);
  const load = useCallback(() => void call<PartyRow[]>('parties.list', { query: q, kind, limit: 500, includeInactive: true }).then(setRows), [q, kind]);
  useEffect(() => {
    const h = setTimeout(load, 120);
    return () => clearTimeout(h);
  }, [load]);

  const balanceCell = (p: PartyRow, c: 'USD' | 'SYP') => {
    const v = partyBalance(p, c);
    // A customer's USD credit limit sits under the balance; red once it is passed.
    const limit = c === 'USD' && p.creditLimitUsd !== null ? p.creditLimitUsd : null;
    const limitLine = limit !== null && <div className={`text-[11px] ${v > limit ? 'font-semibold text-red-600' : 'text-ink-400'}`}>{t('parties.limitOf', { limit: money({ currency: 'USD', minor: limit }, fmt) })}</div>;
    if (v === 0) return <><span className="text-ink-300">—</span>{limitLine}</>;
    return (
      <>
        <span className="inline-flex items-center gap-2">
          <span className={`num font-bold ${v > 0 ? 'text-ink-900' : 'text-amber-700'}`}>{money({ currency: c, minor: Math.abs(v) }, fmt)}</span>
          <span className={`text-[11px] font-semibold ${v > 0 ? 'text-brand-700' : 'text-amber-700'}`}>{v > 0 ? t('parties.owesUs') : t('parties.weOwe')}</span>
        </span>
        {limitLine}
      </>
    );
  };
  const shown = sortRows(
    owing === 'balance' ? rows.filter((p) => partyBalance(p, 'USD') !== 0 || partyBalance(p, 'SYP') !== 0) : rows,
    sort,
    (p, k) => (k === 'name' ? p.nameAr : partyBalance(p, k as 'USD' | 'SYP')),
  );

  return (
    <div className="mx-auto max-w-7xl">
      <Toolbar>
        <Segmented value={kind} onChange={setKind} options={[['customer', <><Icon name="users" />{t('parties.customers')}</>], ['supplier', <><Icon name="truck" />{t('parties.suppliers')}</>]]} />
        <SearchInput className="w-80" value={q} onChange={setQ} placeholder={t('parties.searchPlaceholder')} />
        <Segmented value={owing} onChange={setOwing} options={[['all', t('common.all')], ['balance', t('parties.withBalance')]]} />
        {can('party.edit') && <button className="btn btn-primary ms-auto" onClick={() => setEditing('new')}><Icon name="plus" />{kind === 'customer' ? t('parties.newCustomer') : t('parties.newSupplier')}</button>}
      </Toolbar>
      <div className="card-flush">
        {shown.length === 0 ? (
          <Empty icon="users" text={t('common.none')} hint={q || owing !== 'all' ? undefined : t('parties.emptyHint')} />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <SortTh k="name" sort={sort} onSort={setSort}>{t('common.name')}</SortTh>
                <th className="w-44">{t('parties.phone')}</th>
                <SortTh k="USD" sort={sort} onSort={setSort} className="w-56 text-end">{t('common.usd')}</SortTh>
                <SortTh k="SYP" sort={sort} onSort={setSort} className="w-56 text-end">{t('common.syp')}</SortTh>
                <th className={canSettle ? 'w-40' : 'w-24'} />
              </tr>
            </thead>
            <tbody>
              {/* The row opens the customer's page (balance, invoices, items, statement: DECISIONS T65); editing is the pencil. */}
              {shown.map((p) => (
                <tr
                  key={p.id}
                  className="row-link group"
                  tabIndex={0}
                  onClick={() => openParty(p.id)}
                  onKeyDown={(e) => e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), openParty(p.id))}
                  title={t('partyPage.open')}
                >
                  <td>
                    <div className="flex items-center gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-[13px] font-bold text-brand-800">{initials(p.nameAr)}</span>
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-ink-900">{p.nameAr}</div>
                        <div className="text-xs text-ink-500"><span className="num">{p.code}</span>{p.kind === 'both' && <> · {t('parties.both')}</>}</div>
                      </div>
                    </div>
                  </td>
                  <td className="num text-ink-600">{p.phone ?? ''}</td>
                  <td className="text-end">{balanceCell(p, 'USD')}</td>
                  <td className="text-end">{balanceCell(p, 'SYP')}</td>
                  <td className="text-end">
                    <span className="inline-flex items-center gap-0.5">
                      {canSettle && (() => {
                        const k = kind === 'customer' ? 'receipt' : 'payment';
                        // Shown (soft) when there is something to settle, on hover otherwise.
                        const due = (['USD', 'SYP'] as const).some((c) => owedOn(p, k === 'receipt' ? 'receivable' : 'payable', c) > 0);
                        return (
                          <button className={`btn btn-sm ${due ? 'btn-soft' : 'btn-ghost opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`} onClick={(e) => { e.stopPropagation(); setSettle({ party: p, kind: k }); }}>
                            <Icon name={k === 'receipt' ? 'arrowIn' : 'arrowOut'} />{k === 'receipt' ? t('settle.receive') : t('settle.pay')}
                          </button>
                        );
                      })()}
                      {can('party.edit') && <button className="btn btn-ghost btn-sm btn-icon opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={t('common.edit')} title={t('common.edit')} onClick={(e) => { e.stopPropagation(); setEditing(p); }}><Icon name="edit" /></button>}
                      <Icon name={fmt.lang === 'en' ? 'chevronRight' : 'chevronLeft'} className="size-4 text-ink-300 group-hover:text-ink-500" />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && <PartyEditor party={editing === 'new' ? null : editing} defaultKind={kind} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {settle && <SettlementDialog kind={settle.kind} party={settle.party} onClose={() => setSettle(null)} onPosted={() => { setSettle(null); load(); }} />}
    </div>
  );
}

/** A party row as the list and the customer's page have it (the list rows carry every column). */
export type EditableParty = PartyRow & Partial<Pick<PartyDetails, 'address' | 'notes' | 'defaultPriceLevelId' | 'defaultCurrency' | 'active'>>;

export function PartyEditor({ party, defaultKind, onClose, onSaved }: { party: EditableParty | null; defaultKind: 'customer' | 'supplier'; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [f, setF] = useState({
    code: party?.code ?? '',
    nameAr: party?.nameAr ?? '',
    nameEn: party?.nameEn ?? '',
    kind: party?.kind ?? defaultKind,
    phone: party?.phone ?? '',
    address: party?.address ?? '',
    notes: party?.notes ?? '',
    creditLimit: party?.creditLimitUsd !== null && party?.creditLimitUsd !== undefined ? moneyInput({ currency: 'USD', minor: party.creditLimitUsd }, fmt) : '',
  });
  // `parties.save` writes every column: what this form does not show is sent back as it was
  // (price level, currency, active), or editing would clear it (DECISIONS T65).
  const save = () => act(async () => {
    await call('parties.save', {
      id: party?.id ?? null, code: f.code, nameAr: f.nameAr, nameEn: f.nameEn || null, kind: f.kind, phone: f.phone || null, address: f.address || null, notes: f.notes || null,
      creditLimitUsd: f.creditLimit ? (parseAmount(f.creditLimit, 'USD', fmt)?.minor ?? null) : null,
      defaultPriceLevelId: party?.defaultPriceLevelId ?? null, defaultCurrency: party?.defaultCurrency ?? null, active: party?.active ?? true,
    });
    onSaved();
  }, t('common.saved'));
  return (
    <Dialog title={party ? party.nameAr : t('parties.newParty')} icon="user" onClose={onClose} size="md" footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary min-w-28" onClick={() => void save()}><Icon name="check" />{t('common.save')}</button></>}>
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <span className="label">{t('parties.kind')}</span>
          <Segmented className="w-full" value={f.kind} onChange={(k) => setF({ ...f, kind: k })} options={[['customer', t('parties.customer')], ['supplier', t('parties.supplier')], ['both', t('parties.both')]]} />
        </div>
        <Field label={t('common.nameAr')} className="col-span-2"><input className="input" autoFocus value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
        <Field label={t('common.code')}><input className="input num" placeholder={t('parties.codeAuto')} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label={t('common.nameEn')}><input className="input" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
        <Field label={t('parties.phone')}><input className="input num" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('parties.creditLimit')}><MoneyInput currency="USD" value={f.creditLimit} onChange={(v) => setF({ ...f, creditLimit: v })} /></Field>
        <Field label={t('parties.address')} className="col-span-2"><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label={t('common.notes')} className="col-span-2"><textarea className="input min-h-16 py-2" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

/**
 * A party's statement in one currency with a running balance; a line opens its document. The
 * Statement tab of the customer's page (DECISIONS T65); `stamp` reloads it after a receipt.
 */
export function StatementPanel({ partyId, stamp }: { partyId: string; stamp: number }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [currency, setCurrency] = useState<'USD' | 'SYP'>('USD');
  const [st, setSt] = useState<{ opening: number; closing: number; lines: { date: number; documentId: string | null; number: string | null; type: string | null; memo: string | null; debit: number; credit: number; balance: number }[] } | null>(null);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  useEffect(() => void call<NonNullable<typeof st>>('parties.statement', { partyId, currency }).then(setSt), [partyId, currency, stamp]);
  const m = (v: number) => money({ currency, minor: v }, fmt);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={currency} onChange={setCurrency} options={[['USD', t('common.usd')], ['SYP', t('common.syp')]]} />
        {st && st.lines.some((l) => l.documentId) && <span className="text-[12.5px] text-ink-400">{t('documents.view.hint')}</span>}
        {st && <div className="ms-auto text-[13px] text-ink-500">{t('reports.col.balance')}: <b className={`num text-[17px] ${st.closing < 0 ? 'text-amber-700' : 'text-ink-900'}`}>{m(st.closing)}</b></div>}
        <button className={`btn ${st ? '' : 'ms-auto'}`} onClick={() => void act(() => call('print.statement', { partyId, currency }), t('common.done'))}><Icon name="printer" />{t('common.print')}</button>
      </div>
      {st && (
        <div className="card-flush">
          <table className="tbl">
            <thead><tr><th>{t('common.date')}</th><th>{t('reports.col.number')}</th><th>{t('common.type')}</th><th>{t('reports.col.memo')}</th><th className="text-end">{t('reports.col.debit')}</th><th className="text-end">{t('reports.col.credit')}</th><th className="text-end">{t('reports.col.balance')}</th></tr></thead>
            <tbody>
              <tr className="bg-ink-25"><td colSpan={6} className="font-semibold text-ink-600">{t('reports.opening_balance')}</td><td className="num text-end font-semibold">{m(st.opening)}</td></tr>
              {st.lines.map((l, i) => (
                <tr
                  key={i}
                  className={l.documentId ? 'row-link' : undefined}
                  title={l.documentId ? t('documents.view.open') : undefined}
                  tabIndex={l.documentId ? 0 : undefined}
                  onClick={l.documentId ? () => setOpenDoc(l.documentId) : undefined}
                  onKeyDown={l.documentId ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpenDoc(l.documentId)) : undefined}
                >
                  <td className="whitespace-nowrap text-ink-600">{dateTime(l.date, fmt.lang)}</td><td className="num font-semibold">{l.number}</td><td>{l.type ? t(`documents.types.${l.type}`) : ''}</td><td className="text-ink-600">{l.memo ?? ''}</td>
                  <td className="num text-end">{l.debit ? m(l.debit) : ''}</td><td className="num text-end">{l.credit ? m(l.credit) : ''}</td><td className="num text-end font-bold">{m(l.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {st.lines.length === 0 && <Empty icon="file" text={t('common.none')} />}
        </div>
      )}
      {openDoc && <DocumentDialog documentId={openDoc} onClose={() => setOpenDoc(null)} />}
    </>
  );
}
