import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { convert, type Money } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { dateTime, expiryText, money, moneyInput, parseAmount, parseQty, qty as fmtQty, unitPrice } from '../lib/format';
import { Badge, Callout, Check, Dialog, Empty, Field, MoneyInput, openDialogCount, useAction, useToast, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';
import { scanFeedback } from '../lib/sound';
import { useScanner } from '../lib/scanner';
import type { DocumentListRow } from '../../../shared/documents';

interface Invoice {
  document: { id: string; number: string; currency: 'USD' | 'SYP'; partyId: string | null; total: number; rateE4: number };
  /** cashLimit is set for invoices sold (partly) on credit: the most cash a return may hand back. */
  payment: { paid: number; refunded: number; debtUsd: number; cashLimit: number | null };
  lines: { id: string; itemId: string | null; unitId: string | null; nameAr: string; code: string; unitNameAr: string; qtyE3: number; returnedQtyE3: number; unitPriceE4: number; net: number; factorE3: number; batchNo: string | null; expiryDate: number | null; serials: string[]; returnedSerials: string[] }[];
}

/**
 * A return. The invoice is found by what the customer remembers: the last digits of its number, their name or
 * phone, or an item that was on it, typed or scanned (T89). Opened from an invoice (`invoiceId`) it is there
 * already. Scanning an item of the invoice adds one of it to the return.
 */
export function ReturnDialog({ onClose, invoiceId, onPosted }: { onClose: () => void; invoiceId?: string; onPosted?: () => void }) {
  const { t } = useTranslation();
  const { fmt, rate, refresh, settings } = useApp();
  const act = useAction();
  const toast = useToast();
  const withApproval = useWithApproval();
  const [ref, setRef] = useState('');
  const [inv, setInv] = useState<Invoice | null>(null);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  /** Serial numbers ticked for return, per line (lines sold with serials). */
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [usd, setUsd] = useState('');
  const [syp, setSyp] = useState('');
  const [toAccount, setToAccount] = useState(false);

  const choose = (id: string) =>
    act(async () => {
      setQtys({});
      setPicked({});
      setUsd('');
      setSyp('');
      setToAccount(false);
      setInv(await call<Invoice>('sales.findInvoice', { ref: id }));
    });
  useEffect(() => {
    if (invoiceId) void choose(invoiceId);
  }, [invoiceId]);

  // The invoices that match what was typed (the newest ones before anything is), a moment after typing stops.
  const [found, setFound] = useState<{ q: string; rows: DocumentListRow[] } | null>(null);
  const [sel, setSel] = useState(0);
  const search = (q: string) => call<DocumentListRow[]>('sales.searchInvoices', { query: q });
  useEffect(() => {
    if (inv || invoiceId) return;
    let live = true;
    const h = setTimeout(() => void search(ref).then((rows) => live && (setFound({ q: ref, rows }), setSel(0))).catch(() => undefined), ref ? 180 : 0);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [ref, inv, invoiceId]);
  /** Enter opens the highlighted invoice; typed faster than the search answers, it searches first. */
  const enter = () =>
    act(async () => {
      const rows = found?.q === ref ? found.rows : await search(ref);
      const row = rows[found?.q === ref ? sel : 0];
      if (row) await choose(row.id);
      else setFound({ q: ref, rows });
    });

  const depth = useRef(0);
  useEffect(() => {
    depth.current = openDialogCount();
  }, []);
  const remaining = (l: Invoice['lines'][number]) => l.qtyE3 - l.returnedQtyE3;
  useScanner({
    mode: () => (openDialogCount() > depth.current ? 'block' : 'take'),
    onBlocked: () => scanFeedback('error', settings?.device.scanSound),
    onScan: (code) =>
      void act(async () => {
        if (!inv) return setRef(code);
        const hits = await call<{ itemId: string; unitId: string }[]>('catalog.barcode', { code });
        const line = inv.lines.find((l) => l.serials.length === 0 && hits.some((h) => h.itemId === l.itemId && h.unitId === l.unitId)) ?? inv.lines.find((l) => l.serials.length === 0 && hits.some((h) => h.itemId === l.itemId));
        const next = line ? (parseQty(qtys[line.id] ?? '') ?? 0) + 1000 : 0;
        if (!line || next > remaining(line)) {
          scanFeedback('error', settings?.device.scanSound);
          return toast(t(line ? 'errors.return_exceeds_sold' : 'ret.notOnInvoice', { code }), 'error');
        }
        setQtys((q) => ({ ...q, [line.id]: fmtQty(next) }));
      }),
  });

  // A line sold with serials returns the ticked ones: its quantity follows the count.
  const qtyOf = (l: Invoice['lines'][number]) => (l.serials.length ? ((picked[l.id]?.length ?? 0) ? Number((BigInt((picked[l.id]?.length ?? 0) * 1000) * 1000n) / BigInt(l.factorE3)) : null) : parseQty(qtys[l.id] ?? ''));
  const lines = inv ? inv.lines.map((l) => ({ l, q: qtyOf(l) })).filter((x): x is { l: Invoice['lines'][number]; q: number } => !!x.q) : [];
  const estimate = inv ? lines.reduce((a, { l, q }) => a + Math.floor((l.net * q) / l.qtyE3), 0) : 0;

  // Sold (partly) on credit: cash back is capped at what the customer paid; the rest comes off their account.
  const c = inv?.document.currency ?? 'USD';
  const limit = inv?.payment.cashLimit ?? null;
  const inC = (m: Money | null) => (!m || m.minor === 0 ? 0 : m.currency === c ? m.minor : rate ? convert(m, c, rate.rateE4).minor : 0);
  const cash = toAccount ? 0 : inC(parseAmount(usd, 'USD', fmt)) + inC(parseAmount(syp, 'SYP', fmt));
  const refundable = limit === null ? estimate : Math.min(estimate, limit);
  const overLimit = limit !== null && cash > limit;
  const toAccountRest = (limit !== null || toAccount) && estimate > cash ? estimate - cash : 0;
  const amt = (minor: number) => money({ currency: c, minor }, fmt);

  const post = () =>
    act(async () => {
      if (!inv) return;
      const tenders = toAccount ? [] : ([parseAmount(usd, 'USD', fmt), parseAmount(syp, 'SYP', fmt)].filter((m) => m && m.minor > 0) as { currency: 'USD' | 'SYP'; minor: number }[]);
      const r = await withApproval((tok) =>
        call<{ number: string; printError: string | null }>('sales.return', {
          input: { originalId: inv.document.id, lines: lines.map(({ l, q }) => ({ originalLineId: l.id, qtyE3: q, serials: l.serials.length ? (picked[l.id] ?? []) : null })), refund: { tenders, changeCurrency: 'SYP', toAccount } },
          approvalToken: tok.approvalToken ?? null,
        }),
      );
      toast(t('sale.posted', { number: r.number }));
      if (r.printError) toast(t('sale.printFailed', { error: t(r.printError, { defaultValue: r.printError }) }), 'error');
      await refresh();
      onPosted?.();
      onClose();
    });

  const fillRefund = () => (c === 'USD' ? setUsd(moneyInput({ currency: 'USD', minor: refundable }, fmt)) : setSyp(moneyInput({ currency: 'SYP', minor: refundable }, fmt)));

  return (
    <Dialog
      title={t('ret.title')}
      icon="undo"
      subtitle={inv ? <>{t('ret.invoice')} <b className="num text-ink-800">{inv.document.number}</b></> : t('ret.hint')}
      onClose={onClose}
      wide="xl"
      footer={inv && <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" disabled={!lines.length || overLimit} onClick={() => void post()}><Icon name="check" />{t('ret.post')}</button></>}
    >
      {!inv && !invoiceId && (
        <>
          <div className="relative mt-1 mb-3">
            <Icon name="search" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-400" />
            <input
              className="input ps-9"
              autoFocus
              placeholder={t('ret.searchPlaceholder')}
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              onKeyDown={(e) => {
                const last = (found?.rows.length ?? 0) - 1;
                if (e.key === 'Enter') void enter();
                else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, last)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              }}
            />
          </div>
          {found && found.rows.length === 0 && <Empty icon="receipt" text={t('ret.noneFound')} hint={t('ret.hint')} />}
          {found && found.rows.length > 0 && (
            <div className="card-flush max-h-[52vh] overflow-auto" data-testid="return-invoices">
              <table className="tbl">
                <thead><tr><th>{t('reports.col.number')}</th><th>{t('common.date')}</th><th>{t('sale.customer')}</th><th className="text-end">{t('invoices.col.items')}</th><th className="text-end">{t('common.total')}</th></tr></thead>
                <tbody>
                  {found.rows.map((r, i) => (
                    <tr key={r.id} className={`row-link ${i === sel ? 'sel' : ''}`} onClick={() => void choose(r.id)} onMouseEnter={() => setSel(i)}>
                      <td><span className="num font-semibold text-brand-700">{r.number}</span>{r.returnsCount > 0 && <span className="ms-2"><Badge tone="amber" icon="undo">{t('invoices.hasReturns', { n: r.returnsCount })}</Badge></span>}</td>
                      <td className="text-ink-600">{dateTime(r.date, fmt.lang)}</td>
                      <td>{r.party?.nameAr ?? <span className="text-ink-400">{t('invoices.walkIn')}</span>}</td>
                      <td className="num text-end text-ink-600">{r.itemCount}</td>
                      <td className="num text-end font-semibold">{money({ currency: r.currency, minor: r.total }, fmt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {inv && (
        <div className="grid grid-cols-3 gap-4">
          <div className="col-span-2 space-y-2">
          <div className="flex items-center gap-2">
            {!invoiceId && <button className="btn btn-sm" onClick={() => setInv(null)}><Icon name="search" />{t('ret.other')}</button>}
            <button className="btn btn-sm btn-soft" disabled={!inv.lines.some((l) => l.serials.length === 0 && remaining(l) > 0)} onClick={() => setQtys(Object.fromEntries(inv.lines.filter((l) => l.serials.length === 0 && remaining(l) > 0).map((l) => [l.id, fmtQty(remaining(l))])))}><Icon name="check" />{t('ret.all')}</button>
            <span className="text-xs text-ink-500">{t('ret.scanHint')}</span>
          </div>
          <div className="card-flush">
            <table className="tbl">
              <thead><tr><th>{t('sale.item')}</th><th className="text-end">{t('ret.sold')}</th><th className="text-end">{t('ret.returned')}</th><th className="text-end">{t('sale.unitPrice')}</th><th className="w-32">{t('ret.returnQty')}</th></tr></thead>
              <tbody>
                {inv.lines.map((l) => {
                  const done = l.returnedQtyE3 >= l.qtyE3;
                  return (
                    <tr key={l.id} className={done ? 'opacity-50' : ''}>
                      <td>
                        <div className="font-semibold">{l.nameAr}</div>
                        <div className="text-xs text-ink-500"><span className="num">{l.code}</span> · {l.unitNameAr}{l.batchNo && <> · {t('track.batch')} <span className="num">{l.batchNo}</span>{l.expiryDate !== null && <> ({expiryText(l.expiryDate)})</>}</>}</div>
                        {l.serials.length > 0 && !done && (
                          <div className="mt-1.5">
                            <div className="mb-1 text-[11px] font-semibold text-ink-500">{t('track.returnSerials')}</div>
                            <div className="flex flex-wrap gap-1.5">
                              {l.serials.map((sn) => {
                                const gone = l.returnedSerials.includes(sn);
                                const on = (picked[l.id] ?? []).includes(sn);
                                return (
                                  <label key={sn} className={`num flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs ${gone ? 'border-ink-100 text-ink-300 line-through' : on ? 'border-brand-300 bg-brand-50 text-brand-800' : 'border-ink-200'}`} dir="ltr">
                                    <input type="checkbox" disabled={gone} checked={on} onChange={(e) => setPicked({ ...picked, [l.id]: e.target.checked ? [...(picked[l.id] ?? []), sn] : (picked[l.id] ?? []).filter((x) => x !== sn) })} />
                                    {sn}
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="num text-end">{fmtQty(l.qtyE3, fmt)}</td>
                      <td className="num text-end text-ink-500">{fmtQty(l.returnedQtyE3, fmt)}</td>
                      <td className="num text-end">{unitPrice(inv.document.currency, l.unitPriceE4, fmt)}</td>
                      <td>
                        {l.serials.length ? (
                          <div className="num text-center font-semibold">{fmtQty(qtyOf(l) ?? 0, fmt)}</div>
                        ) : (
                          <input className="input input-sm num text-center" disabled={done} placeholder="0" value={qtys[l.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </div>
          <div className="space-y-3">
            <div className="rounded-xl bg-ink-50 px-4 py-3.5">
              <div className="text-xs font-semibold text-ink-500">{t('ret.refund')}</div>
              <div className="num text-start text-[26px] font-bold">{amt(estimate)}</div>
              {limit !== null && (
                <dl className="mt-2 space-y-1 border-t border-ink-150 pt-2 text-[13px]">
                  <div className="flex justify-between gap-2"><dt className="text-ink-500">{t('ret.paid')}</dt><dd className="num font-semibold">{amt(inv.payment.paid)}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-ink-500">{t('ret.onCredit')}</dt><dd className="num font-semibold">{money({ currency: 'USD', minor: inv.payment.debtUsd }, fmt)}</dd></div>
                  {inv.payment.refunded > 0 && <div className="flex justify-between gap-2"><dt className="text-ink-500">{t('ret.refundedBefore')}</dt><dd className="num font-semibold">{amt(inv.payment.refunded)}</dd></div>}
                  <div className="flex justify-between gap-2"><dt className="font-semibold text-ink-700">{t('ret.cashLimit')}</dt><dd className="num font-bold">{amt(limit)}</dd></div>
                </dl>
              )}
              <button className="btn btn-soft btn-sm mt-2" disabled={!refundable || toAccount} onClick={fillRefund}><Icon name="check" />{refundable < estimate ? t('ret.payPaid', { amount: amt(refundable) }) : t('ret.payInFull')}</button>
            </div>
            <Field label={t('pay.paidUsd')}><MoneyInput currency="USD" value={usd} onChange={setUsd} disabled={toAccount} /></Field>
            <Field label={t('pay.paidSyp')}><MoneyInput currency="SYP" value={syp} onChange={setSyp} disabled={toAccount} /></Field>
            {toAccountRest > 0 && <div className="text-[13px] text-ink-700">{t('ret.toAccountRest')}: <b className="num">{amt(toAccountRest)}</b></div>}
            {overLimit && <Callout tone="red">{t('ret.overLimit', { amount: amt(limit) })}</Callout>}
            {inv.document.partyId && <div className="rounded-xl border border-ink-150 p-3"><Check label={t('ret.toAccount')} checked={toAccount} onChange={setToAccount} /></div>}
          </div>
        </div>
      )}
    </Dialog>
  );
}
