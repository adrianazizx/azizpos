import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { money, parseAmount, parseQty, qty as fmtQty } from '../lib/format';
import { Field, Tabs, useAction, useWithApproval } from '../components/ui';
import { ItemLines, type ItemLine } from '../components/lines';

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
  return (
    <div className="max-w-5xl">
      <Tabs value={tab} onChange={setTab} tabs={[['adjustment', t('stock.adjustment')], ['opening', t('stock.opening')], ['transfer', t('stock.transfer')], ['stocktake', t('stock.stocktake')]]} />
      {(tab === 'adjustment' || tab === 'opening') && <Adjustment kind={tab} warehouses={whs} />}
      {tab === 'transfer' && <Transfer warehouses={whs} />}
      {tab === 'stocktake' && <Stocktake warehouses={whs} />}
    </div>
  );
}

function WarehouseSelect({ warehouses, value, onChange, label }: { warehouses: Warehouse[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <Field label={label}>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" />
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
        return { itemId: l.itemId, deltaQtyE3: base, costUsd: cost };
      }),
    };
    await withApproval((tok) => call('stock.adjust', { input, approvalToken: tok.approvalToken ?? null }));
    setLines([]);
  }, t('common.saved'));
  return (
    <div className="space-y-3">
      <div className="card grid grid-cols-3 gap-3">
        <WarehouseSelect warehouses={warehouses} value={wh} onChange={setWh} label={t('common.warehouse')} />
        <Field label={t('common.notes')} className="col-span-2"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
      <div className="card"><ItemLines lines={lines} onChange={setLines} valueLabel={t('stock.cost')} /></div>
      <p className="text-xs text-slate-500">{t('stock.delta')}: −5 / 5</p>
      <button className="btn btn-primary" disabled={!lines.length} onClick={() => void post()}>{t('stock.post')}</button>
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
    await call('stock.transfer', { fromWarehouseId: from, toWarehouseId: to, lines: lines.map((l) => ({ itemId: l.itemId, unitId: l.unitId, qtyE3: parseQty(l.qty) ?? 0 })) });
    setLines([]);
  }, t('common.saved'));
  return (
    <div className="space-y-3">
      <div className="card grid grid-cols-2 gap-3">
        <WarehouseSelect warehouses={warehouses} value={from} onChange={setFrom} label={t('stock.fromWh')} />
        <WarehouseSelect warehouses={warehouses} value={to} onChange={setTo} label={t('stock.toWh')} />
      </div>
      <div className="card"><ItemLines lines={lines} onChange={setLines} valueLabel="" showValue={false} /></div>
      <button className="btn btn-primary" disabled={!lines.length || !from || !to} onClick={() => void post()}>{t('stock.post')}</button>
    </div>
  );
}

function Stocktake({ warehouses }: { warehouses: Warehouse[] }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [wh, setWh] = useState('');
  const [sheet, setSheet] = useState<{ id: string; code: string; nameAr: string; systemQtyE3: number }[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ lines: { itemId: string; systemQtyE3: number; countedQtyE3: number; deltaQtyE3: number; valueUsd: number }[] } | null>(null);
  const countsInput = () => ({ warehouseId: wh || null, counts: Object.entries(counts).map(([itemId, v]) => ({ itemId, countedQtyE3: parseQty(v) ?? 0 })).filter((c) => counts[c.itemId]?.trim() !== '') });
  return (
    <div className="space-y-3">
      <div className="card flex items-end gap-3">
        <WarehouseSelect warehouses={warehouses} value={wh} onChange={setWh} label={t('common.warehouse')} />
        <button className="btn" onClick={() => void act(async () => setSheet((await call<{ lines: typeof sheet }>('stocktake.sheet', { warehouseId: wh || null })).lines))}>{t('stock.loadSheet')}</button>
        <button className="btn" disabled={!Object.keys(counts).length} onClick={() => void act(async () => setPreview(await call<NonNullable<typeof preview>>('stocktake.preview', countsInput())))}>{t('stock.preview')}</button>
        <button className="btn btn-primary" disabled={!preview} onClick={() => void act(async () => { await withApproval((tok) => call('stocktake.post', { input: countsInput(), approvalToken: tok.approvalToken ?? null })); setCounts({}); setPreview(null); setSheet([]); }, t('common.saved'))}>{t('stock.post')}</button>
      </div>
      <div className="card max-h-[65vh] overflow-auto p-0">
        <table className="tbl">
          <thead><tr><th>{t('common.code')}</th><th>{t('common.name')}</th><th className="text-end">{t('stock.system')}</th><th className="w-32">{t('stock.counted')}</th><th className="text-end">{t('stock.variance')}</th><th className="text-end">{t('stock.value')}</th></tr></thead>
          <tbody>
            {sheet.map((r) => {
              const p = preview?.lines.find((l) => l.itemId === r.id);
              return (
                <tr key={r.id}>
                  <td className="num">{r.code}</td><td>{r.nameAr}</td><td className="num text-end">{fmtQty(r.systemQtyE3, fmt)}</td>
                  <td><input className="input num py-0.5" value={counts[r.id] ?? ''} onChange={(e) => setCounts({ ...counts, [r.id]: e.target.value })} /></td>
                  <td className={`num text-end ${p && p.deltaQtyE3 < 0 ? 'text-red-600' : ''}`}>{p ? fmtQty(p.deltaQtyE3, fmt) : ''}</td>
                  <td className="num text-end">{p ? money({ currency: 'USD', minor: p.valueUsd }, fmt) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
