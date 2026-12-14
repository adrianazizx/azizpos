import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { convert, type Money } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { expiryText, money, moneyInput, parseAmount, parseQty, qty as fmtQty, unitPrice } from '../lib/format';
import { Callout, Check, Dialog, Empty, Field, MoneyInput, useAction, useToast, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';

interface Invoice {
  document: { id: string; number: string; currency: 'USD' | 'SYP'; partyId: string | null; total: number; rateE4: number };
  /** cashLimit is set for invoices sold (partly) on credit: the most cash a return may hand back. */
  payment: { paid: number; refunded: number; debtUsd: number; cashLimit: number | null };
  lines: { id: string; nameAr: string; code: string; unitNameAr: string; qtyE3: number; returnedQtyE3: number; unitPriceE4: number; net: number; factorE3: number; batchNo: string | null; expiryDate: number | null; serials: string[]; returnedSerials: string[] }[];
}

export function ReturnDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt, rate, refresh } = useApp();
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

  const find = () => act(async () => setInv(await call<Invoice>('sales.findInvoice', { ref })));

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
      if (r.printError) toast(t('sale.printFailed', { error: r.printError }), 'error');
      await refresh();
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
      <div className="mb-4 flex gap-2">
        <div className="relative max-w-sm flex-1">
          <Icon name="receipt" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-400" />
          <input className="input num ps-9" autoFocus placeholder={t('ret.invoice')} value={ref} onChange={(e) => setRef(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void find()} />
        </div>
        <button className="btn" onClick={() => void find()}><Icon name="search" />{t('ret.find')}</button>
      </div>
      {!inv && <Empty icon="receipt" text={t('ret.findTitle')} hint={t('ret.hint')} />}
      {inv && (
        <div className="grid grid-cols-3 gap-4">
          <div className="card-flush col-span-2">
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
