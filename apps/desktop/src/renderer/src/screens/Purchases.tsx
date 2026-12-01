import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { money, parseAmount, parseQty, parseUnitPrice } from '../lib/format';
import { Check, Field, Tabs, useAction, useWithApproval } from '../components/ui';
import { PartyPicker, type PartyRow } from '../components/pickers';
import { ItemLines, type ItemLine } from '../components/lines';

export function Purchases() {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [kind, setKind] = useState<'purchase' | 'return'>('purchase');
  const [supplier, setSupplier] = useState<PartyRow | null>(null);
  const [pick, setPick] = useState(false);
  const [currency, setCurrency] = useState<'USD' | 'SYP'>('USD');
  const [rate, setRate] = useState('');
  const [lines, setLines] = useState<ItemLine[]>([]);
  const [paidUsd, setPaidUsd] = useState('');
  const [paidSyp, setPaidSyp] = useState('');
  const [credit, setCredit] = useState(true);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [preview, setPreview] = useState<{ totals: { total: { currency: 'USD' | 'SYP'; minor: number } } } | null>(null);

  const input = () => ({
    kind,
    partyId: supplier?.id ?? null,
    currency,
    rateE4: rate ? parseRate(rate) : null,
    supplierInvoiceNo: invoiceNo || null,
    lines: lines.map((l) => ({ itemId: l.itemId, unitId: l.unitId, qtyE3: parseQty(l.qty) ?? 0, unitCostE4: parseUnitPrice(l.value, currency, fmt) ?? 0 })).filter((l) => l.qtyE3 > 0),
    payment: { tenders: [parseAmount(paidUsd, 'USD', fmt), parseAmount(paidSyp, 'SYP', fmt)].filter((m) => m && m.minor > 0), changeCurrency: currency, credit },
  });

  useEffect(() => {
    const i = input();
    if (i.lines.length === 0) return setPreview(null);
    const h = setTimeout(() => void call<typeof preview>('purchases.preview', i).then(setPreview).catch(() => setPreview(null)), 150);
    return () => clearTimeout(h);
  }, [lines, currency, rate, paidUsd, paidSyp, credit, kind, supplier]);

  const post = () => act(async () => {
    await withApproval((tok) => call('purchases.post', { input: input(), approvalToken: tok.approvalToken ?? null }));
    setLines([]);
    setPaidUsd('');
    setPaidSyp('');
    setInvoiceNo('');
  }, t('common.saved'));

  return (
    <div className="max-w-5xl space-y-3">
      <Tabs value={kind} onChange={setKind} tabs={[['purchase', t('purchases.purchase')], ['return', t('purchases.return')]]} />
      <div className="card grid grid-cols-4 gap-3">
        <Field label={t('purchases.supplier')}><button className="input text-start" onClick={() => setPick(true)}>{supplier?.nameAr ?? '—'}</button></Field>
        <Field label={t('common.currency')}>
          <select className="input" value={currency} onChange={(e) => setCurrency(e.target.value as 'USD' | 'SYP')}><option value="USD">USD</option><option value="SYP">SYP</option></select>
        </Field>
        <Field label={t('purchases.rate')}><input className="input num" placeholder={t('common.optional')} value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        <Field label={t('purchases.supplierInvoice')}><input className="input num" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></Field>
      </div>
      <div className="card"><ItemLines lines={lines} onChange={setLines} valueLabel={t('purchases.unitCost')} /></div>
      <div className="card grid grid-cols-4 items-end gap-3">
        <div className="text-lg">{t('common.total')}: <b className="num">{preview ? money(preview.totals.total, fmt) : '—'}</b></div>
        <Field label={`${t('purchases.paid')} USD`}><input className="input num" value={paidUsd} onChange={(e) => setPaidUsd(e.target.value)} /></Field>
        <Field label={`${t('purchases.paid')} SYP`}><input className="input num" value={paidSyp} onChange={(e) => setPaidSyp(e.target.value)} /></Field>
        <Check label={t('purchases.onCredit')} checked={credit} onChange={setCredit} />
        <div className="col-span-4 flex justify-end"><button className="btn btn-primary" disabled={!preview} onClick={() => void post()}>{t('purchases.post')}</button></div>
      </div>
      {pick && <PartyPicker kind="supplier" onClose={() => setPick(false)} onPick={(p) => { setSupplier(p); setPick(false); }} />}
    </div>
  );
}
