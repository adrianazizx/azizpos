import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { dateTime, money, moneyInput, parseAmount } from '../lib/format';
import { Dialog, Empty, Field, Tabs, useAction } from '../components/ui';
import type { PartyRow } from '../components/pickers';

export function Parties() {
  const { t } = useTranslation();
  const { fmt, can } = useApp();
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<PartyRow[]>([]);
  const [editing, setEditing] = useState<PartyRow | 'new' | null>(null);
  const [statement, setStatement] = useState<PartyRow | null>(null);
  const load = useCallback(() => void call<PartyRow[]>('parties.list', { query: q, kind, limit: 500, includeInactive: true }).then(setRows), [q, kind]);
  useEffect(() => {
    const h = setTimeout(load, 120);
    return () => clearTimeout(h);
  }, [load]);
  const bal = (p: PartyRow, c: 'USD' | 'SYP') => p.balances.filter((b) => b.currency === c).reduce((a, b) => a + b.amount, 0);
  return (
    <div className="space-y-3">
      <Tabs value={kind} onChange={setKind} tabs={[['customer', t('parties.customer')], ['supplier', t('parties.supplier')]]} />
      <div className="flex gap-2">
        <input className="input max-w-md" placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {can('party.edit') && <button className="btn btn-primary ms-auto" onClick={() => setEditing('new')}>{t('parties.newParty')}</button>}
      </div>
      <div className="card p-0">
        {rows.length === 0 ? <Empty text={t('common.none')} /> : (
          <table className="tbl">
            <thead><tr><th>{t('common.code')}</th><th>{t('common.name')}</th><th>{t('parties.phone')}</th><th className="text-end">USD</th><th className="text-end">SYP</th><th /></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50" onDoubleClick={() => setEditing(p)}>
                  <td className="num">{p.code}</td><td>{p.nameAr}</td><td className="num">{p.phone}</td>
                  <td className="num text-end">{money({ currency: 'USD', minor: bal(p, 'USD') }, fmt)}</td>
                  <td className="num text-end">{money({ currency: 'SYP', minor: bal(p, 'SYP') }, fmt)}</td>
                  <td className="text-end"><button className="btn" onClick={() => setStatement(p)}>{t('parties.statement')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && <PartyEditor party={editing === 'new' ? null : editing} defaultKind={kind} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {statement && <StatementDialog party={statement} onClose={() => setStatement(null)} />}
    </div>
  );
}

function PartyEditor({ party, defaultKind, onClose, onSaved }: { party: PartyRow | null; defaultKind: 'customer' | 'supplier'; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [f, setF] = useState({
    code: party?.code ?? '',
    nameAr: party?.nameAr ?? '',
    nameEn: party?.nameEn ?? '',
    kind: party?.kind ?? defaultKind,
    phone: party?.phone ?? '',
    address: '',
    creditLimit: party?.creditLimitUsd !== null && party?.creditLimitUsd !== undefined ? moneyInput({ currency: 'USD', minor: party.creditLimitUsd }, fmt) : '',
  });
  const save = () => act(async () => {
    await call('parties.save', { id: party?.id ?? null, code: f.code, nameAr: f.nameAr, nameEn: f.nameEn || null, kind: f.kind, phone: f.phone || null, address: f.address || null, creditLimitUsd: f.creditLimit ? (parseAmount(f.creditLimit, 'USD', fmt)?.minor ?? null) : null });
    onSaved();
  }, t('common.saved'));
  return (
    <Dialog title={party ? party.nameAr : t('parties.newParty')} onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('common.code')}><input className="input num" autoFocus value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label={t('parties.kind')}>
          <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>
            <option value="customer">{t('parties.customer')}</option><option value="supplier">{t('parties.supplier')}</option><option value="both">{t('parties.both')}</option>
          </select>
        </Field>
        <Field label={t('common.nameAr')}><input className="input" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
        <Field label={t('common.nameEn')}><input className="input" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
        <Field label={t('parties.phone')}><input className="input num" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('parties.creditLimit')}><input className="input num" value={f.creditLimit} onChange={(e) => setF({ ...f, creditLimit: e.target.value })} /></Field>
        <Field label={t('parties.address')} className="col-span-2"><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

function StatementDialog({ party, onClose }: { party: PartyRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [currency, setCurrency] = useState<'USD' | 'SYP'>('USD');
  const [st, setSt] = useState<{ opening: number; closing: number; lines: { date: number; number: string | null; type: string | null; debit: number; credit: number; balance: number }[] } | null>(null);
  useEffect(() => void call<NonNullable<typeof st>>('parties.statement', { partyId: party.id, currency }).then(setSt), [party.id, currency]);
  const m = (v: number) => money({ currency, minor: v }, fmt);
  return (
    <Dialog title={`${t('parties.statement')} — ${party.nameAr}`} onClose={onClose} wide="xl" footer={<button className="btn" onClick={() => void act(() => call('print.statement', { partyId: party.id, currency }), t('common.done'))}>{t('common.print')}</button>}>
      <Tabs value={currency} onChange={setCurrency} tabs={[['USD', t('common.usd')], ['SYP', t('common.syp')]]} />
      {st && (
        <table className="tbl">
          <thead><tr><th>{t('common.date')}</th><th>{t('reports.col.number')}</th><th>{t('common.type')}</th><th className="text-end">{t('reports.col.debit')}</th><th className="text-end">{t('reports.col.credit')}</th><th className="text-end">{t('reports.col.balance')}</th></tr></thead>
          <tbody>
            <tr><td colSpan={5}>{t('reports.opening_balance')}</td><td className="num text-end">{m(st.opening)}</td></tr>
            {st.lines.map((l, i) => (
              <tr key={i}>
                <td>{dateTime(l.date, fmt.lang)}</td><td className="num">{l.number}</td><td>{l.type ? t(`documents.types.${l.type}`) : ''}</td>
                <td className="num text-end">{l.debit ? m(l.debit) : ''}</td><td className="num text-end">{l.credit ? m(l.credit) : ''}</td><td className="num text-end font-semibold">{m(l.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}
