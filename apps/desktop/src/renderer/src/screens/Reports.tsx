import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { divRound, normalizeArabic, parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { useNavParams, useOpenParty } from '../nav';
import { bps, date, dateTime, dayText, money, qty as fmtQty, rate as fmtRate, unitPrice } from '../lib/format';
import { Badge, Empty, Field, PickerButton, SearchInput, Segmented, SortTh, Stat, sortRows, useAction, useToast, type SortState } from '../components/ui';
import { BarChart } from '../components/BarChart';
import { Icon, type IconName } from '../components/icons';
import { ItemSearch, PartyPicker, itemDetail, type PartyRow } from '../components/pickers';
import { DocumentDialog } from './DocumentDialog';

const GROUPS: { key: string; icon: IconName; ids: readonly string[] }[] = [
  { key: 'groupSales', icon: 'cart', ids: ['sales_by_day', 'sales_by_cashier', 'sales_by_item', 'sales_by_category', 'sales_by_customer', 'profit_by_item', 'profit_collected'] },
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
  /** Row key holding the id of the party this name belongs to. */
  partyIdField?: string;
}
interface Result {
  id: string;
  columns: Column[];
  rows: Record<string, unknown>[];
  totals?: Record<string, number>;
}

/** Reports opened lately, newest first (this till only). */
const RECENT_KEY = 'azizpos.reports.recent';
const readRecent = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
};
const TILE_COLS: Record<number, string> = { 1: 'grid-cols-2', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5' };
/** Text and dates read in the page's direction (an Arabic date carries direction marks); numbers are LTR, at the end. */
const cellClass = (kind: string) => (kind === 'text' ? '' : kind === 'date' || kind === 'datetime' ? 'whitespace-nowrap' : 'num text-end');
/** Totals shown green, or red below zero. */
const PROFIT_KEYS = new Set(['profit', 'earned', 'net']);
const NUMERIC = new Set(['money', 'qty', 'int', 'bps', 'rate', 'unit_amount', 'datetime']);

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
  const openParty = useOpenParty();
  const [id, setIdState] = useState(() => report ?? 'sales_by_day');
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<SortState<string> | null>(null);
  const setId = (r: string) => {
    setIdState(r);
    setSort(null);
    const next = [r, ...recent.filter((x) => x !== r)].slice(0, 5);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* the list is only a convenience */
    }
  };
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

  /** A customer's or supplier's name that opens their page (DECISIONS T65). */
  const partyLink = (c: Column, row: Record<string, unknown>) => {
    const partyId = c.partyIdField ? row[c.partyIdField] : null;
    if (typeof partyId !== 'string' || !partyId || !row[c.key]) return null;
    return (
      <button className="text-start font-semibold text-brand-700 hover:underline" title={t('partyPage.open')} onClick={() => openParty(partyId)}>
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

  // The report list: a search over the names; the reports opened lately are chips above the groups,
  // without the open one (it is already marked in its group, so it never shows twice).
  const searching = find.trim() !== '';
  const navGroups = useMemo(() => {
    const needle = normalizeArabic(find.trim().toLowerCase());
    if (!needle) return GROUPS;
    return GROUPS.map((g) => ({ ...g, ids: g.ids.filter((r) => normalizeArabic(t(`reports.${r}`).toLowerCase()).includes(needle)) })).filter((g) => g.ids.length > 0);
  }, [find, t]);
  const recentChips = useMemo(() => {
    const all = new Set(GROUPS.flatMap((g) => g.ids));
    return recent.filter((r) => r !== id && all.has(r)).slice(0, 4);
  }, [recent, id]);
  // The open report stays in view in the list's own scroll (it may be far down when opened from Today).
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [id]);

  // Summary tiles from the totals the report returns; margin where profit and sales are both there.
  const tiles = useMemo(() => {
    if (!res?.totals) return [];
    const cols = res.columns.filter((c) => c.key in (res.totals ?? {}) && c.kind !== 'int').slice(0, 4);
    // Only reports about money get tiles; a lone quantity repeats the totals row.
    if (!cols.some((c) => c.kind === 'money')) return [];
    const out = cols.map((c) => ({ key: c.key, label: t(c.label), value: cell(c, { [c.key]: res.totals?.[c.key] }), tone: PROFIT_KEYS.has(c.key) ? ((res.totals?.[c.key] ?? 0) < 0 ? 'bad' : 'good') : undefined }));
    const sales = res.totals.sales;
    const profit = res.totals.profit;
    if (sales && profit !== undefined && out.length < 5) out.push({ key: 'margin', label: t('reports.col.margin'), value: bps(Number(divRound(BigInt(profit) * 10_000n, BigInt(sales), 'down'))), tone: undefined });
    return out;
  }, [res, fmt]);
  const salesCol = res?.columns.find((c) => c.key === 'sales');
  const chart = res && id === 'sales_by_day' && salesCol && res.rows.length >= 2 && res.rows.length <= 62
    ? res.rows.map((r) => ({ key: String(r.label), label: String(Number(String(r.label).slice(8, 10))), title: dayText(String(r.label), fmt.lang), value: Number(r.sales) || 0 }))
    : null;
  const rows = res ? sortRows(res.rows, sort, (r, k) => { const c = res.columns.find((x) => x.key === k); const v = r[k]; return c && NUMERIC.has(c.kind) && v !== null && v !== undefined && v !== '' ? Number(v) : v === null || v === undefined ? null : String(v); }) : [];

  const preset = (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((k) => { const [a, b] = PRESETS[k](); return a === from && b === to; });
  const hasTotals = !!res?.totals && Object.keys(res.totals).length > 0;

  return (
    <div className="mx-auto grid max-w-[1400px] grid-cols-[264px_minmax(0,1fr)] items-start gap-6">
      <nav aria-label={t('reports.title')} className="sticky top-0 flex max-h-[calc(100vh-104px)] flex-col overflow-hidden rounded-xl border border-ink-150 bg-white shadow-card">
        <div className="border-b border-ink-100 p-3">
          <SearchInput
            className="w-full"
            value={find}
            onChange={setFind}
            placeholder={t('reports.find')}
            onKeyDown={(e) => {
              const first = navGroups[0]?.ids[0];
              if (e.key === 'Enter' && searching && first) setId(first);
            }}
          />
          {!searching && recentChips.length > 0 && (
            <div className="mt-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-400"><Icon name="clock" className="size-3.5" />{t('reports.groupRecent')}</div>
              <div className="flex flex-wrap gap-1.5">
                {recentChips.map((r) => (
                  <button key={r} onClick={() => setId(r)} className="h-7 max-w-full truncate rounded-full border border-ink-150 bg-ink-25 px-2.5 text-[12px] text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700">
                    {t(`reports.${r}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
          {navGroups.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-3 py-8 text-center text-[13px] text-ink-500"><Icon name="search" className="size-5 text-ink-300" />{t('reports.noMatch')}</div>
          )}
          {navGroups.map((g) => (
            <div key={g.key}>
              <div className="flex items-center gap-2.5 px-2 py-1.5">
                <span className={`grid size-7 place-items-center rounded-lg ${g.ids.includes(id) ? 'bg-brand-50 text-brand-600' : 'bg-ink-100 text-ink-500'}`}><Icon name={g.icon} className="size-4" /></span>
                <span className="text-[13px] font-bold text-ink-800">{t(`reports.${g.key}`)}</span>
                <span className="ms-auto min-w-5 rounded-full bg-ink-100 px-1.5 text-center text-[11px] font-semibold leading-5 tabular-nums text-ink-500">{g.ids.length}</span>
              </div>
              {/* A guide line under the group's icon; the open report's bar sits on it. */}
              <div className="ms-[22px] flex flex-col gap-px border-s border-ink-150 ps-2">
                {g.ids.map((r) => (
                  <button
                    key={r}
                    onClick={() => setId(r)}
                    aria-current={id === r ? 'page' : undefined}
                    className={`relative flex min-h-8 items-center rounded-md px-2.5 py-1 text-start text-[13px] leading-snug transition ${id === r ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900'}`}
                  >
                    {id === r && <span className="absolute inset-y-1.5 -start-[10px] w-[3px] rounded-full bg-brand-500" />}
                    {t(`reports.${r}`)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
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
          {id === 'profit_collected' && <p className="mt-3 text-[13px] leading-relaxed text-ink-500">{t('reports.collectedHint')}</p>}
        </div>

        {res && res.rows.length > 0 && tiles.length > 0 && (
          <div className={`grid gap-3 ${TILE_COLS[tiles.length] ?? 'grid-cols-4'}`}>
            {tiles.map((x) => <Stat key={x.key} label={x.label} value={x.value} tone={x.tone as 'good' | 'bad' | undefined} />)}
          </div>
        )}
        {chart && salesCol && (
          <div className="card">
            <BarChart label={t(`reports.${id}`)} bars={chart} format={(v) => cell(salesCol, { [salesCol.key]: v })} height={140} />
          </div>
        )}

        <div className="card-flush">
          {!res ? (
            <Empty icon="chart" text={t(`reports.${id}`)} hint={t('reports.runHint')} />
          ) : res.rows.length === 0 ? (
            <Empty icon="chart" text={t('reports.noRows')} />
          ) : (
            <div className="max-h-[calc(100vh-330px)] overflow-auto">
              <table className="tbl">
                <thead><tr>{res.columns.map((c) => <SortTh key={c.key} k={c.key} sort={sort} onSort={setSort} className={cellClass(c.kind).replace('num', '').trim()}>{t(c.label)}</SortTh>)}</tr></thead>
                <tbody>
                  {rows.map((r, i) => <tr key={i}>{res.columns.map((c) => <td key={c.key} className={cellClass(c.kind)}>{docLink(c, r) ?? partyLink(c, r) ?? cell(c, r)}</td>)}</tr>)}
                </tbody>
                {hasTotals && (
                  <tfoot className="sticky bottom-0">
                    <tr>{res.columns.map((c, i) => <td key={c.key} className={cellClass(c.kind)}>{c.key in (res.totals ?? {}) ? cell(c, { [c.key]: res.totals?.[c.key] }) : i === 0 ? t('reports.totals') : ''}</td>)}</tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </div>
      {pick && <PartyPicker kind={null} onClose={() => setPick(false)} onPick={(p) => { setParty(p); setPick(false); }} />}
      {openDoc && <DocumentDialog documentId={openDoc} onClose={() => setOpenDoc(null)} onOpenParty={(id) => { setOpenDoc(null); openParty(id); }} />}
    </div>
  );
}
