import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import {
  dateTime,
  expiryText,
  money,
  qty as fmtQty,
  rate as fmtRate,
  unitPrice,
} from '../lib/format';
import { Badge, Callout, Dialog, useAction, useErrorText } from '../components/ui';
import { Icon } from '../components/icons';
import type { DocumentDetail, DocumentRef } from '../../../shared/documents';

/** Documents the receipt printer can reprint. */
const PRINTABLE = new Set(['sales_invoice', 'sales_return']);

/**
 * A posted document opened read-only, e.g. from a customer's statement: who, when, every line,
 * totals and how it was paid. A return's invoice and an invoice's returns open in the same window.
 * With `onOpenParty`, the customer's name opens their page (the host closes this dialog first).
 * A purchase also shows the supplier's invoice number and, with `cost.view`, what each line cost
 * in dollars (T68); `highlightItemId` marks the lines of the item it was opened from.
 */
export function DocumentDialog({
  documentId,
  onClose,
  onOpenParty,
  highlightItemId,
}: {
  documentId: string;
  onClose: () => void;
  onOpenParty?: (partyId: string) => void;
  highlightItemId?: string | null;
}) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const errorText = useErrorText();
  const [trail, setTrail] = useState<string[]>([documentId]);
  const id = trail[trail.length - 1] as string;
  const [loaded, setLoaded] = useState<{
    id: string;
    doc: DocumentDetail | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    let live = true;
    call<DocumentDetail>('documents.get', { id }).then(
      (doc) => live && setLoaded({ id, doc, error: null }),
      (err: unknown) => live && setLoaded({ id, doc: null, error: errorText(err) }),
    );
    return () => {
      live = false;
    };
  }, [id, errorText]);
  const current = loaded?.id === id ? loaded : null;
  const doc = current?.doc ?? null;
  const hasDiscount = !!doc?.itemLines.some((l) => l.lineDiscount !== 0);
  const hasCost = !!doc?.itemLines.some((l) => l.cost);
  // Opening stock carries no price or payment, only quantities and their cost.
  const priced = doc?.type !== 'opening_stock';
  const marked = (itemId: string) => !!highlightItemId && itemId === highlightItemId;
  const firstMarked = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    firstMarked.current?.scrollIntoView({ block: 'nearest' });
  }, [doc]);

  const name = (r: { nameAr: string; nameEn: string | null }) =>
    fmt.lang === 'en' && r.nameEn ? r.nameEn : r.nameAr;
  const m = (minor: number, currency = doc?.currency ?? 'USD') => money({ currency, minor }, fmt);
  const typeName = (type: string) => t(`documents.types.${type}`, { defaultValue: type });
  const open = (r: DocumentRef) => setTrail([...trail, r.id]);
  const linkTo = (r: DocumentRef) => (
    <button
      key={r.id}
      className="num font-semibold text-brand-700 hover:underline"
      onClick={() => open(r)}
    >
      {r.number ?? typeName(r.type)}
    </button>
  );

  const title = doc
    ? t('documents.view.title', { type: typeName(doc.type), number: doc.number ?? '' }).trim()
    : current?.error
      ? t('errors.not_found')
      : t('common.loading');
  const subtitle = doc ? (
    <span className="flex flex-wrap items-center gap-x-2">
      {/* An Arabic date reads in its own direction (it ends in ص/م); .num would force LTR and scramble it. */}
      <bdi className="whitespace-nowrap">{dateTime(doc.date, fmt.lang)}</bdi>
      {doc.party && (
        <>
          <span>·</span>
          {onOpenParty ? (
            <button
              className="font-semibold text-brand-700 hover:underline"
              title={t('partyPage.open')}
              onClick={() => onOpenParty(doc.party!.id)}
            >
              {name(doc.party)}
            </button>
          ) : (
            <span className="font-semibold text-ink-700">{name(doc.party)}</span>
          )}
          <span className="num text-ink-400">{doc.party.code}</span>
          {doc.party.phone && <span className="num">{doc.party.phone}</span>}
        </>
      )}
      {doc.supplierInvoiceNo && (
        <>
          <span>·</span>
          <span>
            {t('costs.supplierNo')} <span className="num">{doc.supplierInvoiceNo}</span>
          </span>
        </>
      )}
      {doc.userName && (
        <>
          <span>·</span>
          <span>
            {t('documents.view.user')} {doc.userName}
          </span>
        </>
      )}
    </span>
  ) : undefined;

  return (
    <Dialog
      title={title}
      subtitle={subtitle}
      icon={doc && doc.itemLines.length ? 'receipt' : 'file'}
      onClose={onClose}
      wide="xl"
      footer={
        <>
          {trail.length > 1 && (
            <button className="btn me-auto" onClick={() => setTrail(trail.slice(0, -1))}>
              {t('common.back')}
            </button>
          )}
          <button className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
          {doc && PRINTABLE.has(doc.type) && (
            <button
              className="btn btn-primary"
              onClick={() =>
                void act(
                  () => call('print.document', { id: doc.id, format: 'receipt', copy: true }),
                  t('common.done'),
                )
              }
            >
              <Icon name="printer" />
              {t('sale.reprint')}
            </button>
          )}
        </>
      }
    >
      {current?.error && <Callout tone="red">{current.error}</Callout>}
      {!current && (
        <div className="py-14 text-center text-[13px] text-ink-500">{t('common.loading')}</div>
      )}
      {doc && (
        <div className="space-y-4">
          {(doc.original || doc.returns.length > 0) && (
            <Callout tone="blue" icon="undo">
              {doc.original && (
                <span>
                  {t('documents.view.returnOf')} {typeName(doc.original.type)}{' '}
                  {linkTo(doc.original)}
                </span>
              )}
              {doc.returns.length > 0 && (
                <span className="flex flex-wrap items-center gap-x-3">
                  {t('documents.view.returns')}: {doc.returns.map(linkTo)}
                </span>
              )}
            </Callout>
          )}

          {doc.itemLines.length > 0 && (
            <div className="card-flush">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-10">#</th>
                    <th>{t('sale.item')}</th>
                    <th className="text-end">{t('common.qty')}</th>
                    {priced && <th className="text-end">{t('sale.unitPrice')}</th>}
                    {priced && hasDiscount && <th className="text-end">{t('sale.discount')}</th>}
                    {priced && <th className="text-end">{t('sale.lineTotal')}</th>}
                    {hasCost && <th className="text-end">{t('documents.view.unitCost')}</th>}
                    {hasCost && <th className="text-end">{t('documents.view.costUsd')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {doc.itemLines.map((l, i) => (
                    <tr
                      key={l.id}
                      ref={marked(l.itemId) && doc.itemLines.findIndex((x) => marked(x.itemId)) === i ? firstMarked : undefined}
                      className={marked(l.itemId) ? 'bg-brand-50/40' : undefined}
                    >
                      <td className="num text-ink-400">{i + 1}</td>
                      <td>
                        <div className="font-semibold text-ink-900">
                          {name(l)}
                          {doc.type === 'purchase_invoice' && l.unitPriceE4 === 0 && (
                            <span className="ms-2">
                              <Badge tone="green">{t('documents.view.free')}</Badge>
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-ink-500">
                          <span className="num">{l.code}</span>
                          {l.unitNameAr && <> · {l.unitNameAr}</>}
                          {l.batchNo && (
                            <>
                              {' '}
                              · {t('track.batch')} <span className="num">{l.batchNo}</span>
                            </>
                          )}
                          {l.expiryDate !== null && (
                            <>
                              {' '}
                              · {t('track.expiry')}{' '}
                              <span className="num">{expiryText(l.expiryDate)}</span>
                            </>
                          )}
                        </div>
                        {l.serials.length > 0 && (
                          <div className="num mt-0.5 text-xs text-ink-500">
                            {t('track.serials')}: {l.serials.join('، ')}
                          </div>
                        )}
                      </td>
                      <td className="num text-end">
                        {fmtQty(l.qtyE3, fmt)}
                        {l.returnedQtyE3 > 0 && (
                          <div>
                            <Badge tone="amber">
                              {t('documents.view.returnedQty', {
                                qty: fmtQty(l.returnedQtyE3, fmt),
                              })}
                            </Badge>
                          </div>
                        )}
                      </td>
                      {priced && (
                        <td className="num text-end">
                          {unitPrice(doc.currency, l.unitPriceE4, fmt)}
                        </td>
                      )}
                      {priced && hasDiscount && (
                        <td className="num text-end text-ink-500">
                          {l.lineDiscount ? m(l.lineDiscount) : ''}
                        </td>
                      )}
                      {priced && <td className="num text-end font-semibold">{m(l.net)}</td>}
                      {hasCost && (
                        <td className="num text-end text-ink-700">
                          {l.cost ? unitPrice('USD', l.cost.unitE4, fmt) : ''}
                        </td>
                      )}
                      {hasCost && (
                        <td className="num text-end font-semibold">
                          {l.cost ? m(l.cost.usd, 'USD') : ''}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {doc.accountLines.length > 0 && (
            <div className="card-flush">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t('documents.view.account')}</th>
                    <th>{t('common.party')}</th>
                    <th>{t('documents.view.memo')}</th>
                    <th className="text-end">{t('common.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {doc.accountLines.map((l) => (
                    <tr key={l.id}>
                      <td className="font-semibold">
                        {fmt.lang === 'en' ? (l.accountNameEn ?? l.accountNameAr) : l.accountNameAr}
                      </td>
                      <td>{l.partyName ?? ''}</td>
                      <td className="text-ink-600">{l.memo ?? ''}</td>
                      <td className="num text-end font-semibold">
                        {m(l.amount, l.currency ?? doc.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            {(priced || doc.notes) && (
              <div className="card space-y-2">
                {priced && <h3 className="card-title mb-1">{t('documents.view.payments')}</h3>}
                {priced && doc.payments.map((p, i) => (
                  <Row
                    key={i}
                    label={
                      <>
                        {p.kind === 'change'
                          ? t('documents.view.change')
                          : p.money.minor < 0
                            ? t('documents.view.paidOut')
                            : t('documents.view.paid')}{' '}
                        <span className="text-ink-400">
                          · {fmt.lang === 'en' ? p.cashBoxNameEn : p.cashBoxNameAr}
                        </span>
                      </>
                    }
                    value={money({ currency: p.money.currency, minor: Math.abs(p.money.minor) }, fmt)}
                  />
                ))}
                {priced && doc.debt && (
                  <Row
                    label={t('documents.view.onAccount')}
                    value={money(
                      { currency: doc.debt.currency, minor: Math.abs(doc.debt.minor) },
                      fmt,
                    )}
                    strong
                  />
                )}
                {priced && doc.payments.length === 0 && !doc.debt && (
                  <div className="text-[13px] text-ink-500">{t('common.none')}</div>
                )}
                {doc.notes && (
                  <div className={`text-[13px] text-ink-600 ${priced ? 'border-t border-ink-100 pt-2' : ''}`}>
                    <b>{t('common.notes')}:</b> {doc.notes}
                  </div>
                )}
              </div>
            )}
            <div className="card space-y-2">
              {(doc.discounts !== 0 || doc.tax !== 0) && (
                <Row label={t('sale.subtotal')} value={m(doc.gross)} />
              )}
              {doc.discounts !== 0 && <Row label={t('sale.discounts')} value={m(doc.discounts)} />}
              {doc.tax !== 0 && <Row label={t('sale.tax')} value={m(doc.tax)} />}
              <Row label={t('common.total')} value={m(doc.total)} big />
              <Row label={t('sale.equivalent')} value={money(doc.otherTotal, fmt)} />
              <Row label={t('documents.view.rate')} value={fmtRate(doc.rateE4, fmt)} />
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Row({
  label,
  value,
  strong,
  big,
}: {
  label: ReactNode;
  value: ReactNode;
  strong?: boolean;
  big?: boolean;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 ${big ? 'border-t border-ink-100 pt-2 first:border-t-0 first:pt-0' : ''}`}
    >
      <span
        className={`text-[13px] ${strong || big ? 'font-semibold text-ink-800' : 'text-ink-600'}`}
      >
        {label}
      </span>
      <span
        className={`num ${big ? 'text-[20px] font-bold text-ink-900' : strong ? 'font-bold text-ink-900' : 'text-ink-800'}`}
      >
        {value}
      </span>
    </div>
  );
}
