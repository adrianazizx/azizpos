import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { useOpenParty } from '../nav';
import { money } from '../lib/format';
import { Callout, Empty, Field, SearchInput, Segmented, Stat, useErrorText } from '../components/ui';
import { DocumentsTable } from '../components/documentsTable';
import { DocumentDialog } from './DocumentDialog';
import type { DocumentListResult } from '../../../shared/documents';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const toDate = (s: string, end = false) => (s ? new Date(`${s}T${end ? '23:59:59.999' : '00:00:00'}`).getTime() : null);
type Preset = 'today' | 'thisMonth' | 'lastMonth' | 'all';
const PRESETS: Record<Preset, () => [string, string]> = {
  today: () => [iso(new Date()), iso(new Date())],
  thisMonth: () => {
    const d = new Date();
    return [iso(new Date(d.getFullYear(), d.getMonth(), 1)), iso(d)];
  },
  lastMonth: () => {
    const d = new Date();
    return [iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))];
  },
  all: () => ['', ''],
};

/**
 * Every sales invoice and return (DECISIONS T65): search by number, customer or phone, a date range,
 * invoices or returns, only those left on account. A row opens the invoice; the name, the customer.
 */
export function Invoices() {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const openParty = useOpenParty();
  const errorText = useErrorText();
  const [q, setQ] = useState('');
  const [[from, to], setRange] = useState<[string, string]>(PRESETS.thisMonth);
  const [kind, setKind] = useState<'all' | 'sales_invoice' | 'sales_return'>('all');
  const [pay, setPay] = useState<'all' | 'onAccount'>('all');
  const [res, setRes] = useState<DocumentListResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  /** Bumped when a return was posted from an open invoice: the list reads again. */
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    const h = setTimeout(() => {
      call<DocumentListResult>('documents.list', { from: toDate(from), to: toDate(to, true), kind, query: q.trim() || null, onAccount: pay === 'onAccount' }).then(
        (r) => {
          if (!live) return;
          setRes(r);
          setError(null);
        },
        (e: unknown) => live && setError(errorText(e)),
      );
    }, 150);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [q, from, to, kind, pay, errorText, version]);

  const preset = (Object.keys(PRESETS) as Preset[]).find((k) => {
    const [a, b] = PRESETS[k]();
    return a === from && b === to;
  });
  const usd = (minor: number) => money({ currency: 'USD', minor }, fmt);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('common.search')} className="w-80">
            <SearchInput className="w-full" value={q} onChange={setQ} autoFocus placeholder={t('invoices.searchPlaceholder')} />
          </Field>
          <div>
            <span className="label">{t('common.type')}</span>
            <Segmented value={kind} onChange={setKind} options={[['all', t('common.all')], ['sales_invoice', t('invoices.kindSales')], ['sales_return', t('invoices.kindReturns')]]} />
          </div>
          <div>
            <span className="label">{t('invoices.payFilter')}</span>
            <Segmented value={pay} onChange={setPay} options={[['all', t('common.all')], ['onAccount', t('invoices.col.onAccount')]]} />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <span className="label">{t('common.date')}</span>
            <Segmented value={preset ?? ('' as Preset)} onChange={(k) => setRange(PRESETS[k]())} options={[['today', t('reports.today')], ['thisMonth', t('reports.thisMonth')], ['lastMonth', t('reports.lastMonth')], ['all', t('invoices.allDates')]]} />
          </div>
          <Field label={t('common.from')}><input className="input w-40" type="date" value={from} onChange={(e) => setRange([e.target.value, to])} /></Field>
          <Field label={t('common.to')}><input className="input w-40" type="date" value={to} onChange={(e) => setRange([from, e.target.value])} /></Field>
        </div>
      </div>

      {error && <Callout tone="red">{error}</Callout>}

      {res && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon="receipt" label={t('invoices.tile.count')} value={res.totals.count} />
          <Stat icon="cart" label={t('invoices.tile.sales')} value={usd(res.totals.salesUsd)} sub={t('invoices.tile.inUsd')} />
          <Stat icon="banknote" label={t('invoices.tile.paid')} value={usd(res.totals.paidUsd)} sub={t('invoices.tile.inUsd')} />
          <Stat icon="book" label={t('invoices.col.onAccount')} value={usd(res.totals.debtUsd)} sub={t('invoices.onAccountShort')} tone={res.totals.debtUsd > 0 ? 'brand' : undefined} />
        </div>
      )}

      {res?.truncated && <Callout tone="blue" icon="info">{t('invoices.truncated', { n: res.rows.length })}</Callout>}

      <div className="card-flush">
        {!res ? (
          <div className="py-14 text-center text-[13px] text-ink-500">{t('common.loading')}</div>
        ) : res.rows.length === 0 ? (
          <Empty icon="receipt" text={t('invoices.empty')} hint={q || pay !== 'all' || kind !== 'all' ? undefined : t('invoices.emptyHint')} />
        ) : (
          <div className="max-h-[calc(100vh-380px)] min-h-64 overflow-auto">
            <DocumentsTable rows={res.rows} onOpen={(r) => setOpenDoc(r.id)} onOpenParty={openParty} />
          </div>
        )}
      </div>

      {openDoc && (
        <DocumentDialog
          documentId={openDoc}
          onClose={() => setOpenDoc(null)}
          onChanged={() => setVersion((v) => v + 1)}
          onOpenParty={(id) => {
            setOpenDoc(null);
            openParty(id);
          }}
        />
      )}
    </div>
  );
}
