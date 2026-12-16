import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state';
import { dateTime, money } from '../lib/format';
import { Badge, SortTh, sortRows, type SortState, type Tone } from './ui';
import type { DocumentListRow } from '../../../shared/documents';

const RETURNS = new Set(['sales_return', 'purchase_return']);
const TYPE_TONE: Record<string, Tone> = { sales_return: 'amber', purchase_invoice: 'blue', purchase_return: 'amber', receipt_voucher: 'green', payment_voucher: 'neutral' };
const STATUS_TONE: Record<string, Tone> = { paid: 'green', partial: 'blue', credit: 'amber' };

type SortKey = 'date' | 'number' | 'party' | 'items' | 'total' | 'paid' | 'debt' | 'user';

/** "Paid", "Partly paid", "On account"; a return reads "Refunded in cash", "To the account"… */
export function PayStatus({ row }: { row: DocumentListRow }) {
  const { t } = useTranslation();
  if (row.status === 'none') return null;
  const key = RETURNS.has(row.type) ? `invoices.status.return_${row.status}` : `invoices.status.${row.status}`;
  return <Badge tone={RETURNS.has(row.type) ? 'neutral' : (STATUS_TONE[row.status] ?? 'neutral')}>{t(key)}</Badge>;
}

/**
 * Invoices and returns (or vouchers) as a table: the Invoices screen and a customer's page
 * (DECISIONS T65). A row opens the document; the customer's name opens their page.
 */
export function DocumentsTable({
  rows,
  onOpen,
  onOpenParty,
  showParty = true,
  voucher = false,
}: {
  rows: readonly DocumentListRow[];
  onOpen: (row: DocumentListRow) => void;
  onOpenParty?: (partyId: string) => void;
  showParty?: boolean;
  /** Vouchers: no items, status or "on account" columns. */
  voucher?: boolean;
}) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const [sort, setSort] = useState<SortState<SortKey> | null>(null);
  const partyName = (r: DocumentListRow) => (r.party ? (fmt.lang === 'en' && r.party.nameEn ? r.party.nameEn : r.party.nameAr) : '');
  const shown = sortRows(rows, sort, (r, k) => {
    switch (k as SortKey) {
      case 'date': return r.date;
      case 'number': return r.number;
      case 'party': return partyName(r) || null;
      case 'items': return r.itemCount;
      case 'total': return r.totalUsd;
      case 'paid': return r.paidUsd;
      case 'debt': return r.debtUsd;
      case 'user': return r.userName || null;
    }
  });
  const m = (currency: 'USD' | 'SYP', minor: number) => money({ currency, minor }, fmt);

  return (
    <table className="tbl">
      <thead>
        <tr>
          <SortTh k="date" sort={sort} onSort={setSort} className="w-36">{t('common.date')}</SortTh>
          <SortTh k="number" sort={sort} onSort={setSort}>{t('reports.col.number')}</SortTh>
          <th>{t('common.type')}</th>
          {showParty && <SortTh k="party" sort={sort} onSort={setSort}>{t('invoices.col.customer')}</SortTh>}
          {!voucher && <SortTh k="items" sort={sort} onSort={setSort} className="text-end">{t('invoices.col.items')}</SortTh>}
          <SortTh k="total" sort={sort} onSort={setSort} className="text-end">{voucher ? t('common.amount') : t('common.total')}</SortTh>
          {!voucher && <SortTh k="paid" sort={sort} onSort={setSort} className="text-end">{t('invoices.col.paid')}</SortTh>}
          {!voucher && (
            <SortTh k="debt" sort={sort} onSort={setSort} className="text-end">
              <span title={t('invoices.onAccountHint')}>{t('invoices.col.onAccount')}</span>
            </SortTh>
          )}
          {!voucher && <th>{t('common.status')}</th>}
          <SortTh k="user" sort={sort} onSort={setSort}>{t('invoices.col.cashier')}</SortTh>
        </tr>
      </thead>
      <tbody>
        {shown.map((r) => (
          <tr
            key={r.id}
            className="row-link"
            title={t('documents.view.open')}
            tabIndex={0}
            onClick={() => onOpen(r)}
            onKeyDown={(e) => e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(r))}
          >
            <td className="whitespace-nowrap text-ink-600">{dateTime(r.date, fmt.lang)}</td>
            <td>
              <span className="num font-semibold text-brand-700">{r.number}</span>
              {r.originalNumber && <div className="text-xs text-ink-500">{t('invoices.returnOf', { number: r.originalNumber })}</div>}
            </td>
            <td>
              <span className="inline-flex flex-wrap items-center gap-1">
                <Badge tone={TYPE_TONE[r.type] ?? 'neutral'}>{t(`documents.types.${r.type}`)}</Badge>
                {r.returnsCount > 0 && <Badge tone="amber" icon="undo">{t('invoices.hasReturns', { n: r.returnsCount })}</Badge>}
              </span>
            </td>
            {showParty && (
              <td>
                {r.party ? (
                  onOpenParty ? (
                    <button
                      className="text-start font-semibold text-ink-900 hover:text-brand-700 hover:underline"
                      title={t('partyPage.open')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenParty(r.party!.id);
                      }}
                    >
                      {partyName(r)}
                    </button>
                  ) : (
                    <span className="font-semibold text-ink-900">{partyName(r)}</span>
                  )
                ) : (
                  <span className="text-ink-400">{t('invoices.walkIn')}</span>
                )}
                {r.party?.phone && <div className="num text-xs text-ink-500">{r.party.phone}</div>}
              </td>
            )}
            {!voucher && <td className="num text-end text-ink-600">{r.itemCount}</td>}
            <td className="num text-end font-semibold">{m(r.currency, r.total)}</td>
            {!voucher && <td className="num text-end">{r.paid ? m(r.currency, r.paid) : <span className="text-ink-300">—</span>}</td>}
            {!voucher && <td className="num text-end">{r.debt ? <span className="font-semibold text-amber-800">{m(r.debt.currency, r.debt.minor)}</span> : <span className="text-ink-300">—</span>}</td>}
            {!voucher && <td><PayStatus row={r} /></td>}
            <td className="text-ink-600">{r.userName}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
