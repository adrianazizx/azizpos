import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeArabic, whatsappLink, whatsappNumber } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { date, money, qty as fmtQty } from '../lib/format';
import { Badge, Callout, Empty, SearchInput, SortTh, Stat, Tabs, initials, sortRows, useAction, useErrorText, useToast, type SortState } from '../components/ui';
import { Icon } from '../components/icons';
import { partyBalance } from '../components/pickers';
import { SettlementDialog } from '../components/settlement';
import { DocumentsTable } from '../components/documentsTable';
import { DocumentDialog } from './DocumentDialog';
import { PartyEditor, StatementPanel } from './Parties';
import type { PartyItemRow, PartyOverview, PartyTrade } from '../../../shared/parties';

type Tab = 'invoices' | 'items' | 'payments' | 'statement';

/**
 * A customer's (or supplier's) page over the current screen (DECISIONS T65): who they are, what
 * they owe, what they bought and paid, every invoice, item and payment, and the statement.
 */
export function PartyPage({ partyId, backTo, onBack }: { partyId: string; backTo: string; onBack: () => void }) {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const act = useAction();
  const toast = useToast();
  const errorText = useErrorText();
  const [data, setData] = useState<PartyOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const [tab, setTab] = useState<Tab>('invoices');
  const [find, setFind] = useState('');
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [settle, setSettle] = useState<'receipt' | 'payment' | null>(null);

  useEffect(() => {
    let live = true;
    call<PartyOverview>('parties.overview', { id: partyId }).then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [partyId, stamp, errorText]);

  const back = (
    <button className="btn btn-ghost -ms-2 mb-3" onClick={onBack}>
      <Icon name={fmt.lang === 'en' ? 'chevronLeft' : 'chevronRight'} />
      {t('partyPage.back', { screen: backTo })}
    </button>
  );
  if (error) return <div className="mx-auto max-w-7xl">{back}<Callout tone="red">{error}</Callout></div>;
  if (!data) return <div className="mx-auto max-w-7xl">{back}<div className="py-14 text-center text-[13px] text-ink-500">{t('common.loading')}</div></div>;

  const p = data.party;
  const customer = p.kind !== 'supplier';
  const supplier = p.kind !== 'customer';
  const canSettle = can('voucher.post') || can('sale.create');
  const usd = (minor: number) => money({ currency: 'USD', minor }, fmt);
  const q = normalizeArabic(find.trim());
  const docs = q ? data.documents.filter((d) => normalizeArabic(d.number ?? '').includes(q)) : data.documents;
  const items = customer ? data.itemsSold : data.itemsBought;

  const copyPhone = async () => {
    try {
      await navigator.clipboard.writeText(p.phone ?? '');
      toast(t('partyPage.copied'));
    } catch {
      /* copying is a convenience */
    }
  };

  /**
   * The balance and the last movements as a WhatsApp message (T88). It opens WhatsApp in the browser with the
   * text written; the person reads it there and presses send.
   */
  const sendWhatsapp = () =>
    act(async () => {
      const owed = (['USD', 'SYP'] as const).map((c) => ({ c, v: partyBalance(p, c) })).filter((x) => x.v !== 0);
      const parts = [t('partyPage.waHello', { name: p.nameAr })];
      const shop = String(settings?.shop['shop.nameAr'] ?? '');
      if (owed.length === 0) parts.push(t('partyPage.waSettled', { shop }));
      else parts.push(t(owed.every((x) => x.v < 0) ? 'partyPage.waWeOwe' : 'partyPage.waOwes', { shop, balance: owed.map((x) => money({ currency: x.c, minor: Math.abs(x.v) }, fmt)).join(' + ') }));
      const main = owed[0]?.c ?? 'USD';
      const st = await call<{ lines: { date: number; number: string | null; type: string | null; debit: number; credit: number }[] }>('parties.statement', { partyId: p.id, currency: main });
      const last = st.lines.slice(-5);
      if (last.length > 0) parts.push('', t('partyPage.waLast'), ...last.map((l) => `• ${date(l.date, fmt.lang)} ${l.type ? t(`documents.types.${l.type}`) : ''} ${l.number ?? ''}: ${l.debit ? '+' : '−'}${money({ currency: main, minor: l.debit || l.credit }, fmt)}`));
      const link = whatsappLink(p.phone, parts.join('\n'));
      if (link) window.open(link, '_blank', 'noopener');
    });

  const balanceTile = (c: 'USD' | 'SYP') => {
    const v = partyBalance(p, c);
    const over = c === 'USD' && p.creditLimitUsd !== null && v > p.creditLimitUsd;
    return (
      <Stat
        icon="wallet"
        label={c === 'USD' ? t('partyPage.balanceUsd') : t('partyPage.balanceSyp')}
        value={v === 0 ? <span className="text-ink-400">{t('parties.settled')}</span> : money({ currency: c, minor: Math.abs(v) }, fmt)}
        tone={over ? 'bad' : v < 0 ? 'brand' : undefined}
        sub={
          v === 0
            ? undefined
            : [v > 0 ? t('parties.owesUs') : t('parties.weOwe'), c === 'USD' && p.creditLimitUsd !== null ? t('parties.limitOf', { limit: usd(p.creditLimitUsd) }) : null].filter(Boolean).join(' · ')
        }
      />
    );
  };
  const tradeTiles = (tr: PartyTrade, side: 'sales' | 'purchases') => (
    <>
      <Stat icon={side === 'sales' ? 'cart' : 'truck'} label={t(side === 'sales' ? 'partyPage.bought' : 'partyPage.supplied')} value={usd(tr.netUsd)} sub={t('partyPage.countSub', { invoices: tr.invoices, returns: tr.returns })} />
      <Stat icon="banknote" label={t(side === 'sales' ? 'partyPage.paid' : 'partyPage.paidTo')} value={usd(tr.tillUsd + tr.vouchersUsd)} sub={t(side === 'sales' ? 'partyPage.paidSub' : 'partyPage.paidToSub', { till: usd(tr.tillUsd), vouchers: usd(tr.vouchersUsd) })} />
    </>
  );
  const mainTrade = customer ? data.sales : data.purchases;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {back}

      <div className="card p-5">
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid size-14 shrink-0 place-items-center rounded-full bg-brand-50 text-[18px] font-bold text-brand-800">{initials(p.nameAr)}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[20px] font-bold text-ink-900">{p.nameAr}</h2>
              <Badge tone="brand">{t(`parties.${p.kind}`)}</Badge>
              {!p.active && <Badge tone="red">{t('common.inactive')}</Badge>}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-ink-500">
              <span className="num">{p.code}</span>
              {p.nameEn && <><span>·</span><span dir="ltr">{p.nameEn}</span></>}
            </div>
            <dl className="mt-3 grid gap-x-8 gap-y-1.5 text-[13.5px] sm:grid-cols-2">
              <Info label={t('parties.phone')}>
                {p.phone ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="num font-semibold text-ink-900" dir="ltr">{p.phone}</span>
                    <button className="btn btn-ghost btn-sm h-7 px-2 text-[12px]" onClick={() => void copyPhone()}>{t('partyPage.copy')}</button>
                  </span>
                ) : <span className="text-ink-400">—</span>}
              </Info>
              <Info label={t('parties.address')}>{p.address || <span className="text-ink-400">—</span>}</Info>
              <Info label={t(customer ? 'partyPage.since' : 'partyPage.supplierSince')}>{data.firstDate ? date(data.firstDate, fmt.lang) : <span className="text-ink-400">{t('partyPage.noActivity')}</span>}</Info>
              <Info label={t(customer ? 'partyPage.lastPurchase' : 'partyPage.lastSupply')}>{mainTrade.lastDate ? date(mainTrade.lastDate, fmt.lang) : <span className="text-ink-400">—</span>}</Info>
              {p.notes && <Info label={t('common.notes')} wide>{p.notes}</Info>}
            </dl>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canSettle && customer && <button className="btn btn-soft" onClick={() => setSettle('receipt')}><Icon name="arrowIn" />{t('settle.receive')}</button>}
            {canSettle && supplier && <button className="btn btn-soft" onClick={() => setSettle('payment')}><Icon name="arrowOut" />{t('settle.pay')}</button>}
            {customer && <button className="btn" disabled={!whatsappNumber(p.phone)} title={whatsappNumber(p.phone) ? undefined : t('partyPage.waNoPhone')} onClick={() => void sendWhatsapp()}><Icon name="phone" />{t('partyPage.whatsapp')}</button>}
            {can('party.edit') && <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" />{t('common.edit')}</button>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {balanceTile('USD')}
        {balanceTile('SYP')}
        {tradeTiles(mainTrade, customer ? 'sales' : 'purchases')}
      </div>
      {p.kind === 'both' && (data.purchases.invoices > 0 || data.purchases.vouchersUsd !== 0) && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tradeTiles(data.purchases, 'purchases')}</div>}

      <div className="card p-4 pb-5">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            ['invoices', t('partyPage.tabInvoices', { n: data.documents.length })],
            ['items', t(customer ? 'partyPage.tabItems' : 'partyPage.tabItemsSupplied', { n: items.length })],
            ['payments', t('partyPage.tabPayments', { n: data.vouchers.length })],
            ['statement', t('parties.statement')],
          ]}
        />
        {tab === 'invoices' && (
          <>
            {data.documents.length > 0 && (
              <div className="mb-3 flex items-center gap-3">
                <SearchInput className="w-72" value={find} onChange={setFind} placeholder={t('partyPage.findInvoice')} />
                <span className="text-[12.5px] text-ink-400">{t('invoices.onAccountShort')}</span>
              </div>
            )}
            <div className="card-flush">
              {docs.length === 0 ? <Empty icon="receipt" text={t('partyPage.noInvoices')} /> : <DocumentsTable rows={docs} showParty={false} onOpen={(r) => setOpenDoc(r.id)} />}
            </div>
          </>
        )}
        {tab === 'items' && <ItemsPanel rows={items} hiddenCosts={supplier && !customer && !can('cost.view')} />}
        {tab === 'payments' && (
          <div className="card-flush">
            {data.vouchers.length === 0 ? <Empty icon="wallet" text={t('partyPage.noPayments')} /> : <DocumentsTable rows={data.vouchers} showParty={false} voucher onOpen={(r) => setOpenDoc(r.id)} />}
          </div>
        )}
        {tab === 'statement' && <StatementPanel partyId={p.id} stamp={stamp} />}
      </div>

      {openDoc && <DocumentDialog documentId={openDoc} onClose={() => setOpenDoc(null)} onChanged={() => setStamp((n) => n + 1)} />}
      {editing && <PartyEditor party={p} defaultKind={customer ? 'customer' : 'supplier'} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setStamp((n) => n + 1); }} />}
      {settle && <SettlementDialog kind={settle} party={p} onClose={() => setSettle(null)} onPosted={() => { setSettle(null); setStamp((n) => n + 1); }} />}
    </div>
  );
}

function Info({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`flex items-baseline gap-2 ${wide ? 'sm:col-span-2' : ''}`}>
      <dt className="w-28 shrink-0 text-[12.5px] text-ink-500">{label}</dt>
      <dd className="min-w-0 text-ink-800">{children}</dd>
    </div>
  );
}

type ItemSort = 'name' | 'qty' | 'invoices' | 'usd' | 'last';

/** What the party bought (or supplied), net of returns. */
function ItemsPanel({ rows, hiddenCosts }: { rows: readonly PartyItemRow[]; hiddenCosts: boolean }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<SortState<ItemSort> | null>(null);
  const name = (r: PartyItemRow) => (fmt.lang === 'en' && r.nameEn ? r.nameEn : r.nameAr);
  const shown = useMemo(() => {
    const q = normalizeArabic(find.trim());
    const hits = q ? rows.filter((r) => normalizeArabic(`${r.code} ${r.nameAr} ${r.nameEn ?? ''}`).includes(q)) : rows;
    return sortRows(hits, sort, (r, k) => (k === 'name' ? name(r) : k === 'qty' ? r.qtyE3 : k === 'invoices' ? r.invoices : k === 'usd' ? r.usd : r.lastDate));
  }, [rows, find, sort, fmt.lang]);
  if (hiddenCosts) return <Empty icon="lock" text={t('partyPage.costsHidden')} />;
  if (rows.length === 0) return <div className="card-flush"><Empty icon="box" text={t('partyPage.noItems')} /></div>;
  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <SearchInput className="w-72" value={find} onChange={setFind} placeholder={t('partyPage.findItem')} />
        <span className="text-[12.5px] text-ink-400">{t('partyPage.itemsHint')}</span>
      </div>
      <div className="card-flush">
        <table className="tbl">
          <thead>
            <tr>
              <SortTh k="name" sort={sort} onSort={setSort}>{t('sale.item')}</SortTh>
              <SortTh k="qty" sort={sort} onSort={setSort} className="text-end">{t('common.qty')}</SortTh>
              <SortTh k="invoices" sort={sort} onSort={setSort} className="text-end">{t('partyPage.itemInvoices')}</SortTh>
              <SortTh k="usd" sort={sort} onSort={setSort} className="text-end">{t('partyPage.itemTotal')}</SortTh>
              <SortTh k="last" sort={sort} onSort={setSort}>{t('partyPage.itemLast')}</SortTh>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.itemId}>
                <td>
                  <div className="font-semibold text-ink-900">{name(r)}</div>
                  <div className="num text-xs text-ink-500">{r.code}</div>
                </td>
                <td className="num text-end">{fmtQty(r.qtyE3, fmt)} <span className="text-xs text-ink-500">{r.unitNameAr}</span></td>
                <td className="num text-end text-ink-600">{r.invoices}</td>
                <td className="num text-end font-semibold">{money({ currency: 'USD', minor: r.usd }, fmt)}</td>
                <td className="whitespace-nowrap text-ink-600">{date(r.lastDate, fmt.lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
