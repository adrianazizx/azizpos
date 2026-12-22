import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { parseAmount, parseQty } from '../lib/format';
import { Callout, Field, Section, Segmented, Toolbar, useAction, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';
import { ItemLines, lineTracking, type ItemLine } from '../components/lines';
import { StocktakeTab } from './Stocktake';

type Tab = 'adjustment' | 'opening' | 'transfer' | 'stocktake';
interface Warehouse {
  id: string;
  code: string;
  nameAr: string;
}

export function StockScreen() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('adjustment');
  const [whs, setWhs] = useState<Warehouse[]>([]);
  useEffect(() => void call<Warehouse[]>('warehouses.list').then(setWhs), []);
  const hint = { adjustment: t('stock.adjustmentHint'), opening: t('stock.openingHint'), transfer: t('stock.transferHint'), stocktake: t('stock.stocktakeHint') }[tab];
  return (
    <div className="mx-auto max-w-7xl">
      <Toolbar>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            ['adjustment', <><Icon name="edit" />{t('stock.adjustment')}</>],
            ['opening', <><Icon name="package" />{t('stock.opening')}</>],
            ['transfer', <><Icon name="exchange" />{t('stock.transfer')}</>],
            ['stocktake', <><Icon name="hash" />{t('stock.stocktake')}</>],
          ]}
        />
      </Toolbar>
      <div className="mb-4"><Callout tone="blue" icon="info">{hint}</Callout></div>
      {(tab === 'adjustment' || tab === 'opening') && <Adjustment key={tab} kind={tab} warehouses={whs} />}
      {tab === 'transfer' && <Transfer warehouses={whs} />}
      {tab === 'stocktake' && <StocktakeTab warehouses={whs} />}
    </div>
  );
}

function WarehouseSelect({ warehouses, value, onChange, label, allowDefault = true }: { warehouses: Warehouse[]; value: string; onChange: (v: string) => void; label: string; allowDefault?: boolean }) {
  const { t } = useTranslation();
  return (
    <Field label={label}>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allowDefault ? t('stock.defaultWh') : '—'}</option>
        {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.nameAr}</option>)}
      </select>
    </Field>
  );
}

function Adjustment({ kind, warehouses }: { kind: 'adjustment' | 'opening'; warehouses: Warehouse[] }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [wh, setWh] = useState('');
  const [lines, setLines] = useState<ItemLine[]>([]);
  const [notes, setNotes] = useState('');
  const post = () => act(async () => {
    const input = {
      kind,
      warehouseId: wh || null,
      notes: notes || null,
      lines: lines.map((l) => {
        const factor = l.units.find((u) => u.id === l.unitId)?.factorE3 ?? 1000;
        const neg = l.qty.trim().startsWith('-');
        const q = parseQty(l.qty.replace('-', '')) ?? 0;
        const base = Number((BigInt(q) * BigInt(factor)) / 1000n) * (neg ? -1 : 1);
        const cost = l.value ? (parseAmount(l.value, 'USD', fmt)?.minor ?? null) : null;
        return { itemId: l.itemId, deltaQtyE3: base, costUsd: cost, ...lineTracking(l) };
      }),
    };
    await withApproval((tok) => call('stock.adjust', { input, approvalToken: tok.approvalToken ?? null }));
    setLines([]);
  }, t('common.saved'));
  return (
    <div className="grid grid-cols-3 items-start gap-5">
      <Section flush title={t('purchases.items')} icon="box" className="col-span-2">
        <ItemLines lines={lines} onChange={setLines} valueLabel={t('stock.cost')} direction={kind === 'opening' ? 'in' : 'signed'} warehouseId={wh || null} />
      </Section>
      <Section title={kind === 'opening' ? t('stock.opening') : t('stock.adjustment')} icon="file">
        <div className="space-y-3">
          <WarehouseSelect warehouses={warehouses} value={wh} onChange={setWh} label={t('common.warehouse')} />
          <Field label={t('common.notes')}><textarea className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <button className="btn btn-primary btn-lg w-full" disabled={!lines.length} onClick={() => void post()}><Icon name="check" />{t('stock.post')}</button>
          {!lines.length && <p className="hint text-center">{t('why.addItems')}</p>}
        </div>
      </Section>
    </div>
  );
}

function Transfer({ warehouses }: { warehouses: Warehouse[] }) {
  const { t } = useTranslation();
  const act = useAction();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [lines, setLines] = useState<ItemLine[]>([]);
  const post = () => act(async () => {
    await call('stock.transfer', { fromWarehouseId: from, toWarehouseId: to, lines: lines.map((l) => { const tr = lineTracking(l); return { itemId: l.itemId, unitId: l.unitId, qtyE3: parseQty(l.qty) ?? 0, batchNo: tr.batchNo, serials: tr.serials }; }) });
    setLines([]);
  }, t('common.saved'));
  return (
    <div className="grid grid-cols-3 items-start gap-5">
      <Section flush title={t('purchases.items')} icon="box" className="col-span-2">
        <ItemLines lines={lines} onChange={setLines} valueLabel="" showValue={false} direction="out" warehouseId={from || null} />
      </Section>
      <Section title={t('stock.transfer')} icon="exchange">
        <div className="space-y-3">
          <WarehouseSelect warehouses={warehouses} value={from} onChange={setFrom} label={t('stock.fromWh')} allowDefault={false} />
          <div className="grid place-items-center text-ink-300"><Icon name="chevronDown" className="size-5" /></div>
          <WarehouseSelect warehouses={warehouses} value={to} onChange={setTo} label={t('stock.toWh')} allowDefault={false} />
          <button className="btn btn-primary btn-lg w-full" disabled={!lines.length || !from || !to} onClick={() => void post()}><Icon name="check" />{t('stock.post')}</button>
          {(!lines.length || !from || !to) && <p className="hint text-center">{[!lines.length && t('why.addItems'), (!from || !to) && t('why.chooseStores')].filter(Boolean).join(' · ')}</p>}
        </div>
      </Section>
    </div>
  );
}
