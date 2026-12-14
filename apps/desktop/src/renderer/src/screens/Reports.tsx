import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { useNavParams } from '../nav';
import { bps, date, dateTime, dayText, money, qty as fmtQty, rate as fmtRate, unitPrice } from '../lib/format';
import { Badge, Empty, Field, PickerButton, Segmented, useAction, useToast } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { ItemSearch, PartyPicker, itemDetail, type PartyRow } from '../components/pickers';
import { DocumentDialog } from './DocumentDialog';

const GROUPS: { key: string; icon: IconName; ids: readonly string[] }[] = [
  { key: 'groupSales', icon: 'cart', ids: ['sales_by_day', 'sales_by_cashier', 'sales_by_item', 'sales_by_category', 'sales_by_customer', 'profit_by_item'] },
  { key: 'groupStock', icon: 'layers', ids: ['stock_on_hand', 'item_movement', 'low_stock', 'negative_stock', 'batch_stock', 'serial_history', 'cost_changes'] },
  { key: 'groupParties', icon: 'users', ids: ['party_statement', 'receivables_ageing', 'payables_ageing'] },
  { key: 'groupCash', icon: 'wallet', ids: ['cash_box_movement', 'expenses'] },
  { key: 'groupBooks', icon: 'book', ids: ['trial_balance', 'profit_and_loss', 'balance_sheet', 'exchange_realised', 'exchange_unrealised', 'price_impact', 'rate_history'] },
  { key: 'groupAudit', icon: 'shield', ids: ['audit_log', 'documents'] },
];

interface Column {
  key: string;
  label: string;
  kind: string;
  currency?: 'USD' | 'SYP' | { field: string };
  total?: boolean;
  /** Row key holding the id of the document this number belongs to. */
  documentIdField?: string;
}
interface Result {
  id: string;
  columns: Column[];
  rows: Record<string, unknown>[];
  totals?: Record<string, number>;
}

const toDate = (s: string, end = false) => (s ? new Date(`${s}T${end ? '23:59:59' : '00:00:00'}`).getTime() : null);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PRESETS: Record<'today' | 'thisMonth' | 'lastMonth', () => [string, string]> = {
  today: () => [iso(new Date()), iso(new Date())],
  thisMonth: () => {
    const d = new Date();
    return [iso(new Date(d.getFullYear(), d.getMonth(), 1)), iso(d)];
  },
  lastMonth: () => {
    const d = new Date();
    return [iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))];
  },
};

export function Reports() {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const toast = useToast();
  const { report } = useNavParams();
  const [id, setId] = useState(() => report ?? 'sales_by_day');
  const [[from, to], setRange] = useState<[string, string]>(PRESETS.thisMonth);
  const [view, setView] = useState<'usd' | 'syp_doc' | 'syp_at'>('usd');
  const [viewRate, setViewRate] = useState('');
  const [item, setItem] = useState<{ id: string; name: string } | null>(null);
  const [party, setParty] = useState<PartyRow | null>(null);
  const [currency, setCurrency] = useState<'USD' | 'SYP'>('USD');
  const [pick, setPick] = useState(false);
  const [query, setQuery] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [openDoc, setOpenDoc] = useState<string | null>(null);

  const needsRate = view === 'syp_at' || id === 'price_impact' || id === 'exchange_unrealised';
  const ready = (id !== 'item_movement' || !!item) && (id !== 'party_statement' || !!party) && (id !== 'serial_history' || !!query.trim());
  const params = () => ({ id, from: toDate(from), to: toDate(to, true), view, viewRateE4: viewRate ? parseRate(viewRate) : null, itemId: item?.id ?? null, partyId: party?.id ?? null, currency, query: query.trim() || null });
  const run = () =>
    act(async () => {
      setBusy(true);
      try {
        setRes(await call<Result>('reports.run', params()));
      } finally {
        setBusy(false);
      }
    });
  useEffect(() => {
    setRes(null);
    if (ready && !needsRate) void run();
  }, [id]);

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
      case 'date': return typeof v === 'number' ? date(v, fmt.lang) : dayText(String(v), fmt.lang);
      case 'datetime': return typeof v === 'number' ? dateTime(v, fmt.lang) : String(v);
      default: {
        const s = String(v);
        return s.includes('.') && /^[a-z_.]+$/.test(s) ? t(s, { defaultValue: s }) : s;
      }
    }
  };

  /** A document number that opens the document (invoice, return, voucher…). */
  const docLink = (c: Column, row: Record<string, unknown>) => {
    const docId = c.documentIdField ? row[c.documentIdField] : null;
    if (typeof docId !== 'string' || !docId || !row[c.key]) return null;
    return (
      <button className="num font-semibold text-brand-700 hover:underline" title={t('documents.view.open')} onClick={() => setOpenDoc(docId)}>
        {cell(c, row)}
      </button>
    );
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

  const preset = (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((k) => { const [a, b] = PRESETS[k](); return a === from && b === to; });
  const hasTotals = !!res?.totals && Object.keys(res.totals).length > 0;

  return (
    <div className="mx-auto grid max-w-[1400px] grid-cols-[248px_minmax(0,1fr)] items-start gap-6">
      <nav className="sticky top-0 space-y-4">
        {GROUPS.map((g) => (
          <div key={g.key}>
            <div className="mb-1 flex items-center gap-2 px-2.5 text-[11px] font-semibold tracking-wide text-ink-400"><Icon name={g.icon} className="size-3.5" />{t(`reports.${g.key}`)}</div>
            <div className="flex flex-col gap-px">
              {g.ids.map((r) => (
                <button key={r} onClick={() => setId(r)} className={`rounded-lg px-2.5 py-[7px] text-start text-[13.5px] transition ${id === r ? 'bg-white font-semibold text-brand-700 shadow-card ring-1 ring-ink-150' : 'text-ink-600 hover:bg-white/70 hover:text-ink-900'}`}>
                  {t(`reports.${r}`)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="min-w-0 space-y-4">
        <div className="card p-4">
          <div className="mb-4 flex items-center gap-3">
            <h2 className="text-[18px] font-bold text-ink-900">{t(`reports.${id}`)}</h2>
            {res && <Badge>{t('reports.rows', { n: res.rows.length })}</Badge>}
            <div className="ms-auto flex gap-2">
              <button className="btn" disabled={!res} onClick={() => void doExport('xlsx')}><Icon name="sheet" />{t('reports.xlsx')}</button>
              <button className="btn" disabled={!res} onClick={() => void doExport('pdf')}><Icon name="file" />{t('reports.pdf')}</button>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <span className="label">{t('common.date')}</span>
              <Segmented value={preset ?? ('' as keyof typeof PRESETS)} onChange={(k) => setRange(PRESETS[k]())} options={[['today', t('reports.today')], ['thisMonth', t('reports.thisMonth')], ['lastMonth', t('reports.lastMonth')]]} />
            </div>
            <Field label={t('common.from')}><input className="input w-40" type="date" value={from} onChange={(e) => setRange([e.target.value, to])} /></Field>
            <Field label={t('common.to')}><input className="input w-40" type="date" value={to} onChange={(e) => setRange([from, e.target.value])} /></Field>
            <Field label={t('reports.view')}>
              <select className="input w-56" value={view} onChange={(e) => setView(e.target.value as typeof view)}>
                <option value="usd">{t('reports.viewUsd')}</option><option value="syp_doc">{t('reports.viewSypDoc')}</option><option value="syp_at">{t('reports.viewSypAt')}</option>
              </select>
            </Field>
            {needsRate && <Field label={t('reports.rateFor')}><input className="input num w-28 text-center" value={viewRate} onChange={(e) => setViewRate(e.target.value)} /></Field>}
            {id === 'item_movement' && (
              <div className="w-72">
                <span className="label">{t('reports.item')}</span>
                {item ? <PickerButton icon="box" value={item.name} placeholder="" onClick={() => setItem(null)} /> : <ItemSearch placeholder={t('reports.pickItem')} onPick={(h) => void itemDetail(h.itemId).then((d) => setItem({ id: d.item.id, name: d.item.nameAr }))} />}
              </div>
            )}
            {id === 'serial_history' && (
              <Field label={t('reports.serialQuery')} className="w-72">
                <input className="input num" dir="ltr" autoFocus placeholder={t('reports.serialHint')} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ready && void run()} />
              </Field>
            )}
            {id === 'party_statement' && (
              <>
                <Field label={t('reports.party')} className="w-64"><PickerButton icon="users" value={party?.nameAr} placeholder={t('reports.pickParty')} onClick={() => setPick(true)} /></Field>
                <div>
                  <span className="label">{t('common.currency')}</span>
                  <Segmented value={currency} onChange={setCurrency} options={[['USD', t('common.usd')], ['SYP', t('common.syp')]]} />
                </div>
              </>
            )}
            <button className="btn btn-primary ms-auto min-w-28" disabled={busy || !ready} onClick={() => void run()}><Icon name="refresh" className={busy ? 'size-4 animate-spin' : 'size-4'} />{t('reports.run')}</button>
          </div>
        </div>

        <div className="card-flush">
          {!res ? (
            <Empty icon="chart" text={t(`reports.${id}`)} hint={t('reports.runHint')} />
          ) : res.rows.length === 0 ? (
            <Empty icon="chart" text={t('reports.noRows')} />
          ) : (
            <div className="max-h-[calc(100vh-330px)] overflow-auto">
              <table className="tbl">
                <thead><tr>{res.columns.map((c) => <th key={c.key} className={c.kind === 'text' ? '' : 'text-end'}>{t(c.label)}</th>)}</tr></thead>
                <tbody>
                  {res.rows.map((r, i) => <tr key={i}>{res.columns.map((c) => <td key={c.key} className={c.kind === 'text' ? '' : 'num text-end'}>{docLink(c, r) ?? cell(c, r)}</td>)}</tr>)}
                </tbody>
                {hasTotals && (
                  <tfoot className="sticky bottom-0">
                    <tr>{res.columns.map((c, i) => <td key={c.key} className={c.kind === 'text' ? '' : 'num text-end'}>{c.key in (res.totals ?? {}) ? cell(c, { [c.key]: res.totals?.[c.key] }) : i === 0 ? t('reports.totals') : ''}</td>)}</tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </div>
      {pick && <PartyPicker kind={null} onClose={() => setPick(false)} onPick={(p) => { setParty(p); setPick(false); }} />}
      {openDoc && <DocumentDialog documentId={openDoc} onClose={() => setOpenDoc(null)} />}
    </div>
  );
}
