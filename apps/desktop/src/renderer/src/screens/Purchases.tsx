import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { money, parseAmount, parseQty, parseUnitPrice } from '../lib/format';
import { Check, Field, MoneyInput, PickerButton, Section, Segmented, Toolbar, currencyMark, useAction, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';
import { PartyPicker, type PartyRow } from '../components/pickers';
import { ItemLines, lineTracking, type ItemLine } from '../components/lines';
import { useKeptForm } from '../lib/keep';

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
  // The purchase being typed in is kept until it is posted (DECISIONS T53).
  useKeptForm('purchases', { kind, supplier, currency, rate, lines, paidUsd, paidSyp, credit, invoiceNo }, (f) => f.lines.length === 0, (f) => {
    setKind(f.kind); setSupplier(f.supplier); setCurrency(f.currency); setRate(f.rate); setLines(f.lines); setPaidUsd(f.paidUsd); setPaidSyp(f.paidSyp); setCredit(f.credit); setInvoiceNo(f.invoiceNo);
  });

  const input = () => ({
    kind,
    partyId: supplier?.id ?? null,
    currency,
    rateE4: rate ? parseRate(rate) : null,
    supplierInvoiceNo: invoiceNo || null,
    lines: lines.map((l) => ({ itemId: l.itemId, unitId: l.unitId, qtyE3: parseQty(l.qty) ?? 0, unitCostE4: parseUnitPrice(l.value, currency, fmt) ?? 0, ...lineTracking(l) })).filter((l) => l.qtyE3 > 0),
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
    <div className="mx-auto max-w-7xl">
      <Toolbar>
        <Segmented value={kind} onChange={setKind} options={[['purchase', <><Icon name="truck" />{t('purchases.purchase')}</>], ['return', <><Icon name="undo" />{t('purchases.return')}</>]]} />
      </Toolbar>
      <div className="grid grid-cols-3 items-start gap-5">
        <Section flush title={t('purchases.items')} icon="box" className="col-span-2">
          <ItemLines lines={lines} onChange={setLines} direction={kind === 'purchase' ? 'in' : 'out'} valueLabel={`${t('purchases.unitCost')} (${currencyMark(currency)})`} emptyText={t('purchases.emptyLines')} />
        </Section>
        <div className="space-y-5">
          <Section title={t('purchases.details')} icon="file">
            <div className="space-y-3">
              <Field label={t('purchases.supplier')}><PickerButton icon="truck" value={supplier?.nameAr} placeholder={t('purchases.chooseSupplier')} onClick={() => setPick(true)} /></Field>
              <div>
                <span className="label">{t('common.currency')}</span>
                <Segmented className="w-full" value={currency} onChange={setCurrency} options={[['USD', t('common.usd')], ['SYP', t('common.syp')]]} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('purchases.rate')} hint={t('purchases.rateHint')}><input className="input num" placeholder={t('common.optional')} value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
                <Field label={t('purchases.supplierInvoice')}><input className="input num" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></Field>
              </div>
            </div>
          </Section>
          <Section title={t('purchases.payment')} icon="banknote">
            <div className="mb-4 rounded-xl bg-ink-50 px-4 py-3">
              <div className="text-xs font-semibold text-ink-500">{t('common.total')}</div>
              <div className="num text-start text-[26px] font-bold">{preview ? money(preview.totals.total, fmt) : '—'}</div>
            </div>
            <div className="space-y-3">
              <Field label={`${t('purchases.paid')} — ${t('common.usd')}`}><MoneyInput currency="USD" value={paidUsd} onChange={setPaidUsd} /></Field>
              <Field label={`${t('purchases.paid')} — ${t('common.syp')}`}><MoneyInput currency="SYP" value={paidSyp} onChange={setPaidSyp} /></Field>
              <Check label={t('purchases.onCredit')} checked={credit} onChange={setCredit} />
              <button className="btn btn-primary btn-lg w-full" disabled={!preview} onClick={() => void post()}><Icon name="check" />{t('purchases.post')}</button>
              {!preview && <p className="hint text-center">{t('why.addItems')}</p>}
            </div>
          </Section>
        </div>
      </div>
      {pick && <PartyPicker kind="supplier" onClose={() => setPick(false)} onPick={(p) => { setSupplier(p); setPick(false); }} />}
    </div>
  );
}
