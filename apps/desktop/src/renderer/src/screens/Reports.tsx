import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { bps, dateTime, money, qty as fmtQty, rate as fmtRate, unitPrice } from '../lib/format';
import { Field, useAction, useToast } from '../components/ui';
import { ItemSearch, PartyPicker, type PartyRow } from '../components/pickers';

const IDS = ['sales_by_day', 'sales_by_cashier', 'sales_by_item', 'sales_by_category', 'sales_by_customer', 'profit_by_item', 'stock_on_hand', 'item_movement', 'low_stock', 'negative_stock', 'party_statement', 'receivables_ageing', 'payables_ageing', 'cash_box_movement', 'expenses', 'trial_balance', 'profit_and_loss', 'balance_sheet', 'exchange_realised', 'exchange_unrealised', 'price_impact', 'rate_history', 'audit_log', 'documents'] as const;

interface Column {
  key: string;
  label: string;
  kind: string;
  currency?: 'USD' | 'SYP' | { field: string };
  total?: boolean;
}
interface Result {
  id: string;
  columns: Column[];
  rows: Record<string, unknown>[];
  totals?: Record<string, number>;
}

const toDate = (s: string, end = false) => (s ? new Date(`${s}T${end ? '23:59:59' : '00:00:00'}`).getTime() : null);

export function Reports() {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const toast = useToast();
  const [id, setId] = useState<(typeof IDS)[number]>('sales_by_day');
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 8) + '01');
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [view, setView] = useState<'usd' | 'syp_doc' | 'syp_at'>('usd');
  const [viewRate, setViewRate] = useState('');
  const [item, setItem] = useState<string | null>(null);
  const [party, setParty] = useState<PartyRow | null>(null);
  const [currency, setCurrency] = useState<'USD' | 'SYP'>('USD');
  const [pick, setPick] = useState(false);
  const [res, setRes] = useState<Result | null>(null);

  const params = () => ({ id, from: toDate(from), to: toDate(to, true), view, viewRateE4: viewRate ? parseRate(viewRate) : null, itemId: item, partyId: party?.id ?? null, currency });
  const run = () => act(async () => setRes(await call<Result>('reports.run', params())));
  useEffect(() => setRes(null), [id]);

  const cell = (c: Column, row: Record<string, unknown>) => {
    const v = row[c.key];
    if (v === null || v === undefined || v === '') return '';
    const cur = c.currency ? (typeof c.currency === 'object' ? (row[c.currency.field] as 'USD' | 'SYP') : c.currency) : 'USD';
    switch (c.kind) {
      case 'money': return money({ currency: cur, minor: Number(v) }, fmt);
      case 'unit_amount': return unitPrice(cur, Number(v), fmt);
      case 'qty': return fmtQty(Number(v), fmt);
      case 'rate': return fmtRate(Number(v), fmt);
      case 'bps': return bps(Number(v));
      case 'int': return String(v);
      case 'date':
      case 'datetime': return typeof v === 'number' ? dateTime(v, fmt.lang) : String(v);
      default: {
        const s = String(v);
        return s.includes('.') && /^[a-z_.]+$/.test(s) ? t(s, { defaultValue: s }) : s;
      }
    }
  };

  const doExport = (format: 'xlsx' | 'pdf') =>
    act(async () => {
      if (!res) return;
      const headers = Object.fromEntries(res.columns.map((c) => [c.key, t(c.label)]));
      const values: Record<string, string> = {};
      for (const r of res.rows) for (const c of res.columns) { const v = r[c.key]; if (typeof v === 'string' && /^[a-z_.]+$/.test(v) && v.includes('.')) values[v] = t(v); }
      const file = await call<string | null>('reports.export', { params: params(), format, labels: { title: t(`reports.${id}`), headers, values, lang: fmt.lang, sypUnit: fmt.sypUnit } });
      if (file) toast(t('reports.exported', { file }));
    });

  return (
    <div className="space-y-3">
      <div className="card grid grid-cols-6 items-end gap-3">
        <Field label={t('reports.title')} className="col-span-2">
          <select className="input" value={id} onChange={(e) => setId(e.target.value as typeof id)}>{IDS.map((r) => <option key={r} value={r}>{t(`reports.${r}`)}</option>)}</select>
        </Field>
        <Field label={t('common.from')}><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t('common.to')}><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label={t('reports.view')}>
          <select className="input" value={view} onChange={(e) => setView(e.target.value as typeof view)}>
            <option value="usd">{t('reports.viewUsd')}</option><option value="syp_doc">{t('reports.viewSypDoc')}</option><option value="syp_at">{t('reports.viewSypAt')}</option>
          </select>
        </Field>
        {(view === 'syp_at' || id === 'price_impact' || id === 'exchange_unrealised') && <Field label={t('reports.rateFor')}><input className="input num" value={viewRate} onChange={(e) => setViewRate(e.target.value)} /></Field>}
        {id === 'item_movement' && <div className="col-span-2"><ItemSearch placeholder={t('reports.item')} onPick={(h) => setItem(h.itemId)} /></div>}
        {id === 'party_statement' && (
          <>
            <Field label={t('reports.party')}><button className="input text-start" onClick={() => setPick(true)}>{party?.nameAr ?? '—'}</button></Field>
            <Field label={t('common.currency')}><select className="input" value={currency} onChange={(e) => setCurrency(e.target.value as 'USD' | 'SYP')}><option value="USD">USD</option><option value="SYP">SYP</option></select></Field>
          </>
        )}
        <div className="col-span-6 flex gap-2">
          <button className="btn btn-primary" onClick={() => void run()}>{t('reports.run')}</button>
          <button className="btn" disabled={!res} onClick={() => void doExport('xlsx')}>{t('reports.xlsx')}</button>
          <button className="btn" disabled={!res} onClick={() => void doExport('pdf')}>{t('reports.pdf')}</button>
        </div>
      </div>
      {res && (
        <div className="card max-h-[65vh] overflow-auto p-0">
          <table className="tbl">
            <thead><tr>{res.columns.map((c) => <th key={c.key} className={c.kind === 'text' ? '' : 'text-end'}>{t(c.label)}</th>)}</tr></thead>
            <tbody>
              {res.rows.map((r, i) => <tr key={i}>{res.columns.map((c) => <td key={c.key} className={c.kind === 'text' ? '' : 'num text-end'}>{cell(c, r)}</td>)}</tr>)}
              {res.totals && Object.keys(res.totals).length > 0 && (
                <tr className="font-bold">{res.columns.map((c, i) => <td key={c.key} className={c.kind === 'text' ? '' : 'num text-end'}>{c.key in (res.totals ?? {}) ? cell(c, { [c.key]: res.totals?.[c.key] }) : i === 0 ? t('reports.totals') : ''}</td>)}</tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {pick && <PartyPicker kind={null} onClose={() => setPick(false)} onPick={(p) => { setParty(p); setPick(false); }} />}
    </div>
  );
}
