import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { convertUnit, costChangeBps, parseRate, unitCost } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { money, parseAmount, parseQty, parseUnitPrice, unitPrice } from '../lib/format';
import { Check, Field, MoneyInput, PickerButton, Section, Segmented, Toolbar, currencyMark, useAction, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';
import { PartyPicker, latinDigits, looksLikeBarcode, type PartyRow } from '../components/pickers';
import { ItemLines, lineFor, lineTracking, type ItemLine } from '../components/lines';
import { LabelsDialog } from '../components/labels';
import { useKeptForm } from '../lib/keep';
import { ChangeBadge, CostChangesDialog, ltr, pricingCostE4 } from '../components/costs';
import { ItemEditor } from './Catalog';
import type { CostSummary } from '../../../shared/costs';

export function Purchases() {
  const { t } = useTranslation();
  const { fmt, can, rate: current } = useApp();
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
  // Last and average cost of the items on the lines (T51), and the items to re-price after posting.
  const [costs, setCosts] = useState<Map<string, CostSummary>>(new Map());
  const [review, setReview] = useState<CostSummary[] | null>(null);
  const [editItem, setEditItem] = useState<string | null>(null);
  const seeCost = can('cost.view');
  // An item the supplier sent that is not in the catalog yet: added from here (T69). The text
  // that found nothing becomes its barcode (or its name), and the saved item goes on the invoice.
  const [creating, setCreating] = useState<string | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [labelsQr, setLabelsQr] = useState(false);
  const canCreate = kind === 'purchase' && can('catalog.edit');
  const addItem = (itemId: string, unitId?: string) =>
    act(async () => {
      const line = await lineFor(itemId, unitId);
      setLines((ls) => [...ls, line]);
      setCreating(null);
    });

  useEffect(() => {
    const missing = [...new Set(lines.map((l) => l.itemId))].filter((id) => !costs.has(id));
    if (!seeCost || missing.length === 0) return;
    void call<CostSummary[]>('costs.summary', { itemIds: missing }).then((list) => setCosts((m) => new Map([...m, ...list.map((c) => [c.itemId, c] as const)])));
  }, [lines, seeCost]);

  const lineHint = (l: ItemLine) => {
    const s = costs.get(l.itemId);
    const ce = pricingCostE4(s);
    if (ce === null) return null;
    const last = unitCost({ currency: 'USD', e4: ce }, l.units.find((u) => u.id === l.unitId)?.factorE3 ?? 1000);
    const typed = l.value.trim() ? parseUnitPrice(l.value, currency, fmt) : null;
    const r = (rate ? parseRate(rate) : null) ?? current?.rateE4 ?? null;
    const typedUsd = typed === null ? null : currency === 'USD' ? typed : r ? convertUnit({ currency: 'SYP', e4: typed }, 'USD', r).e4 : null;
    return (
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[11px] text-ink-500">
        <span className="whitespace-nowrap tabular-nums">{t(s?.last ? 'costs.lineLast' : 'costs.lineAvg', { amount: ltr(unitPrice('USD', last.e4, fmt)) })}</span>
        <ChangeBadge value={typedUsd === null ? null : costChangeBps(last.e4, typedUsd)} />
      </div>
    );
  };

  const refreshReview = async (ids: string[], documentId?: string) => {
    const after = await call<CostSummary[]>('costs.summary', { itemIds: ids });
    setCosts((m) => new Map([...m, ...after.map((c) => [c.itemId, c] as const)]));
    return after.filter((c) => (documentId ? c.last?.documentId === documentId : true) && c.previous && c.changeBps);
  };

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
    const posted = await withApproval((tok) => call<{ id: string }>('purchases.post', { input: input(), approvalToken: tok.approvalToken ?? null }));
    const ids = [...new Set(lines.map((l) => l.itemId))];
    if (kind === 'purchase' && seeCost && ids.length > 0) {
      // Costs that moved on this invoice: offer to re-price those items now.
      const changed = await refreshReview(ids, posted.id);
      if (changed.length > 0) setReview(changed);
    }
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
          <ItemLines lines={lines} onChange={setLines} direction={kind === 'purchase' ? 'in' : 'out'} valueLabel={`${t('purchases.unitCost')} (${currencyMark(currency)})`} emptyText={t('purchases.emptyLines')} hint={seeCost ? lineHint : undefined} onCreate={canCreate ? setCreating : undefined} />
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
      {review && <CostChangesDialog items={review} onEdit={setEditItem} onClose={() => setReview(null)} />}
      {editItem && (
        <ItemEditor
          id={editItem}
          onClose={() => setEditItem(null)}
          onSaved={() => {
            setEditItem(null);
            if (review) void refreshReview(review.map((r) => r.itemId)).then((list) => setReview(list.length ? list : null));
          }}
        />
      )}
      {creating !== null && (
        <ItemEditor
          id={null}
          initial={looksLikeBarcode(creating) ? { barcode: latinDigits(creating.trim()) } : { nameAr: creating.trim() }}
          useExisting={{ label: t('purchases.useThisItem'), onUse: (itemId, unitId) => void addItem(itemId, unitId) }}
          onClose={() => setCreating(null)}
          onSaved={(savedId, print) => {
            void addItem(savedId);
            if (print) {
              setLabelsQr(print === 'qr');
              setLabels([savedId]);
            }
          }}
        />
      )}
      {labels.length > 0 && <LabelsDialog items={labels.map((itemId) => ({ itemId }))} priceQr={labelsQr} onClose={() => setLabels([])} />}
      {pick && <PartyPicker kind="supplier" onClose={() => setPick(false)} onPick={(p) => { setSupplier(p); setPick(false); }} />}
    </div>
  );
}
