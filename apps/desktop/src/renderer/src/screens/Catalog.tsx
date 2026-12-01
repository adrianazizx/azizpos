import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseDecimal } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { parseQty, parseUnitPrice, qty as fmtQty, unitPrice, unitPriceInput } from '../lib/format';
import { Check, Dialog, Empty, Field, useAction, useWithApproval } from '../components/ui';
import { forgetItem, itemDetail, type ItemDetail, type ItemHit } from '../components/pickers';

interface Category {
  id: string;
  parentId: string | null;
  nameAr: string;
  nameEn: string | null;
}
interface Level {
  id: string;
  nameAr: string;
  nameEn: string;
}

export function Catalog() {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<ItemHit[]>([]);
  const [count, setCount] = useState(0);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [cats, setCats] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const retail = String(settings?.shop['sales.defaultPriceLevelId'] ?? '');

  const load = useCallback(() => {
    void call<ItemHit[]>('catalog.list', { query: q, limit: 300, includeInactive: true, priceLevelId: retail }).then(setRows);
    void call<number>('catalog.count').then(setCount);
  }, [q, retail]);
  useEffect(() => {
    const h = setTimeout(load, 150);
    return () => clearTimeout(h);
  }, [load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <input className="input max-w-md" placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <span className="text-sm text-slate-500">{t('catalog.count', { n: count })}</span>
        <div className="ms-auto flex gap-2">
          {selected.size > 0 && <button className="btn" onClick={() => setLabels([...selected])}>{t('catalog.labels')} ({selected.size})</button>}
          {can('catalog.edit') && <button className="btn" onClick={() => setCats(true)}>{t('catalog.categories')}</button>}
          {can('catalog.edit') && <button className="btn btn-primary" onClick={() => setEditing('new')}>{t('catalog.newItem')}</button>}
        </div>
      </div>
      <div className="card p-0">
        {rows.length === 0 ? (
          <Empty text={t('common.none')} />
        ) : (
          <table className="tbl">
            <thead><tr><th /><th>{t('common.code')}</th><th>{t('common.name')}</th><th className="text-end">{t('catalog.stock')}</th><th className="text-end">{t('common.price')}</th><th>{t('common.status')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onDoubleClick={() => setEditing(r.id)}>
                  <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={selected.has(r.id)} onChange={(e) => { const s = new Set(selected); if (e.target.checked) s.add(r.id); else s.delete(r.id); setSelected(s); }} /></td>
                  <td className="num">{r.code}</td>
                  <td>{r.nameAr}{r.nameEn ? <span className="ms-2 text-xs text-slate-400">{r.nameEn}</span> : null}</td>
                  <td className={`num text-end ${r.stockQtyE3 < 0 ? 'text-red-600' : ''}`}>{fmtQty(r.stockQtyE3, fmt)}</td>
                  <td className="num text-end">{r.basePrice ? unitPrice(r.basePrice.currency, r.basePrice.priceE4, fmt) : '—'}</td>
                  <td>{r.active ? '' : <span className="text-xs text-slate-400">{t('common.inactive')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && <ItemEditor id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {cats && <CategoriesDialog onClose={() => setCats(false)} />}
      {labels.length > 0 && <LabelsDialog itemIds={labels} priceLevelId={retail} onClose={() => setLabels([])} />}
    </div>
  );
}

interface UnitDraft {
  id?: string;
  nameAr: string;
  nameEn: string;
  factor: string;
  isBase: boolean;
  barcodes: string;
}

function ItemEditor({ id, onClose, onSaved }: { id: string | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [cats, setCats] = useState<Category[]>([]);
  const [levels, setLevels] = useState<Level[]>([]);
  const [f, setF] = useState({ code: '', nameAr: '', nameEn: '', categoryId: '', tax: '0', minQty: '', maxQty: '', active: true, trackBatches: false, trackSerials: false, notes: '' });
  const [units, setUnits] = useState<UnitDraft[]>([{ nameAr: 'قطعة', nameEn: 'Piece', factor: '1', isBase: true, barcodes: '' }]);
  // prices[unitIndex][levelId] = { currency, text }
  const [prices, setPrices] = useState<Record<number, Record<string, { currency: 'USD' | 'SYP'; text: string }>>>({});
  const showBatch = !!settings?.shop['catalog.showBatchFields'];
  const showSerial = !!settings?.shop['catalog.showSerialFields'];

  useEffect(() => {
    void call<Category[]>('categories.list').then(setCats);
    void call<Level[]>('priceLevels.list').then(setLevels);
    if (!id) return;
    void itemDetail(id, true).then((d: ItemDetail) => {
      const it = d.item;
      setF({ code: it.code, nameAr: it.nameAr, nameEn: it.nameEn ?? '', categoryId: it.categoryId ?? '', tax: String(it.taxBps / 100), minQty: it.minQtyE3 === null ? '' : fmtQty(it.minQtyE3), maxQty: it.maxQtyE3 === null ? '' : fmtQty(it.maxQtyE3), active: it.active, trackBatches: it.trackBatches, trackSerials: it.trackSerials, notes: it.notes ?? '' });
      setUnits(d.units.map((u) => ({ id: u.id, nameAr: u.nameAr, nameEn: u.nameEn ?? '', factor: fmtQty(u.factorE3), isBase: u.isBase, barcodes: u.barcodes.join(', ') })));
      const p: typeof prices = {};
      d.units.forEach((u, i) => {
        p[i] = {};
        for (const pr of d.prices.filter((x) => x.unitId === u.id)) (p[i] as Record<string, { currency: 'USD' | 'SYP'; text: string }>)[pr.priceLevelId] = { currency: pr.currency, text: unitPriceInput(pr.currency, pr.priceE4, fmt) };
      });
      setPrices(p);
    });
  }, [id, fmt]);

  const save = () =>
    act(async () => {
      const item = {
        id,
        code: f.code,
        nameAr: f.nameAr,
        nameEn: f.nameEn || null,
        categoryId: f.categoryId || null,
        taxBps: Number(parseDecimal(f.tax || '0', 2) ?? 0n),
        minQtyE3: f.minQty ? parseQty(f.minQty) : null,
        maxQtyE3: f.maxQty ? parseQty(f.maxQty) : null,
        active: f.active,
        trackBatches: f.trackBatches,
        trackSerials: f.trackSerials,
        notes: f.notes || null,
        units: units.map((u) => ({ id: u.id ?? null, nameAr: u.nameAr, nameEn: u.nameEn || null, factorE3: parseQty(u.factor) ?? 1000, isBase: u.isBase, barcodes: u.barcodes.split(/[,\s]+/).map((b) => b.trim()).filter(Boolean) })),
        prices: Object.entries(prices).flatMap(([ui, byLevel]) =>
          Object.entries(byLevel)
            .filter(([, p]) => p.text.trim() !== '')
            .map(([levelId, p]) => ({ unitIndex: Number(ui), priceLevelId: levelId, currency: p.currency, priceE4: parseUnitPrice(p.text, p.currency, fmt) ?? 0 })),
        ),
      };
      await withApproval((tok) => call('catalog.save', { item, approvalToken: tok.approvalToken ?? null }));
      if (id) forgetItem(id);
      onSaved();
    }, t('common.saved'));

  const remove = () =>
    act(async () => {
      if (!id) return;
      const r = await call<'deleted' | 'deactivated'>('catalog.delete', { id });
      if (r === 'deactivated') alert(t('catalog.deactivated'));
      onSaved();
    });

  const setPrice = (ui: number, levelId: string, patch: Partial<{ currency: 'USD' | 'SYP'; text: string }>) =>
    setPrices((p) => ({ ...p, [ui]: { ...(p[ui] ?? {}), [levelId]: { currency: 'USD', text: '', ...(p[ui]?.[levelId] ?? {}), ...patch } } }));

  const editable = can('catalog.edit');
  return (
    <Dialog
      title={id ? f.nameAr : t('catalog.newItem')}
      onClose={onClose}
      wide="xl"
      footer={
        editable && (
          <>
            {id && <button className="btn btn-danger me-auto" onClick={() => void remove()}>{t('common.delete')}</button>}
            <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button>
          </>
        )
      }
    >
      <div className="grid grid-cols-4 gap-3">
        <Field label={t('common.code')}><input className="input num" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} autoFocus /></Field>
        <Field label={t('common.nameAr')} className="col-span-2"><input className="input" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
        <Field label={t('common.nameEn')}><input className="input" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
        <Field label={t('catalog.category')}>
          <select className="input" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            <option value="" />
            {cats.map((c) => <option key={c.id} value={c.id}>{c.nameAr}</option>)}
          </select>
        </Field>
        <Field label={t('catalog.tax')}><input className="input num" value={f.tax} onChange={(e) => setF({ ...f, tax: e.target.value })} /></Field>
        <Field label={t('catalog.minQty')}><input className="input num" value={f.minQty} onChange={(e) => setF({ ...f, minQty: e.target.value })} /></Field>
        <Field label={t('catalog.maxQty')}><input className="input num" value={f.maxQty} onChange={(e) => setF({ ...f, maxQty: e.target.value })} /></Field>
        <div className="col-span-4 flex gap-6">
          <Check label={t('common.active')} checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
          {showBatch && <Check label={t('catalog.batch')} checked={f.trackBatches} onChange={(v) => setF({ ...f, trackBatches: v })} />}
          {showSerial && <Check label={t('catalog.serial')} checked={f.trackSerials} onChange={(v) => setF({ ...f, trackSerials: v })} />}
        </div>
      </div>

      <h3 className="mb-2 mt-5 font-semibold">{t('catalog.units')} / {t('catalog.prices')}</h3>
      <table className="tbl">
        <thead>
          <tr>
            <th>{t('catalog.base')}</th><th>{t('common.unit')}</th><th>{t('catalog.factor')}</th><th>{t('catalog.barcodes')}</th>
            {levels.map((l) => <th key={l.id}>{fmt.lang === 'en' ? l.nameEn : l.nameAr}</th>)}
            <th />
          </tr>
        </thead>
        <tbody>
          {units.map((u, i) => (
            <tr key={i}>
              <td><input type="radio" checked={u.isBase} onChange={() => setUnits(units.map((x, j) => ({ ...x, isBase: j === i, factor: j === i ? '1' : x.factor })))} /></td>
              <td><input className="input py-0.5" value={u.nameAr} onChange={(e) => setUnits(units.map((x, j) => (j === i ? { ...x, nameAr: e.target.value } : x)))} /></td>
              <td><input className="input num w-20 py-0.5" disabled={u.isBase} value={u.factor} onChange={(e) => setUnits(units.map((x, j) => (j === i ? { ...x, factor: e.target.value } : x)))} /></td>
              <td><input className="input num py-0.5" value={u.barcodes} onChange={(e) => setUnits(units.map((x, j) => (j === i ? { ...x, barcodes: e.target.value } : x)))} /></td>
              {levels.map((l) => {
                const p = prices[i]?.[l.id] ?? { currency: 'USD' as const, text: '' };
                return (
                  <td key={l.id}>
                    <div className="flex gap-1">
                      <input className="input num w-24 py-0.5" value={p.text} onChange={(e) => setPrice(i, l.id, { text: e.target.value })} />
                      <select className="input w-16 py-0.5" value={p.currency} onChange={(e) => setPrice(i, l.id, { currency: e.target.value as 'USD' | 'SYP' })}><option value="USD">$</option><option value="SYP">ل.س</option></select>
                    </div>
                  </td>
                );
              })}
              <td>{!u.isBase && <button className="text-slate-400 hover:text-red-600" onClick={() => setUnits(units.filter((_, j) => j !== i))}>✕</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn mt-2" onClick={() => setUnits([...units, { nameAr: 'كرتونة', nameEn: 'Carton', factor: '12', isBase: false, barcodes: '' }])}>{t('catalog.addUnit')}</button>
      <Field label={t('common.notes')} className="mt-3"><textarea className="input" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
    </Dialog>
  );
}

function CategoriesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const [rows, setRows] = useState<Category[]>([]);
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const load = () => void call<Category[]>('categories.list').then(setRows);
  useEffect(load, []);
  return (
    <Dialog title={t('catalog.categories')} onClose={onClose} wide>
      <div className="mb-3 flex gap-2">
        <input className="input" placeholder={t('catalog.newCategory')} value={name} onChange={(e) => setName(e.target.value)} />
        <select className="input w-48" value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="">{t('catalog.parent')}</option>
          {rows.map((c) => <option key={c.id} value={c.id}>{c.nameAr}</option>)}
        </select>
        <button className="btn btn-primary" onClick={() => void act(async () => { await call('categories.save', { nameAr: name, parentId: parent || null }); setName(''); load(); })}>{t('common.add')}</button>
      </div>
      <table className="tbl">
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>{c.nameAr}</td>
              <td className="text-slate-500">{rows.find((p) => p.id === c.parentId)?.nameAr}</td>
              <td className="text-end"><button className="btn" onClick={() => void act(async () => { await call('categories.delete', { id: c.id }); load(); })}>{t('common.delete')}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}

function LabelsDialog({ itemIds, priceLevelId, onClose }: { itemIds: string[]; priceLevelId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const [copies, setCopies] = useState('1');
  const [layout, setLayout] = useState<'a4-3x8' | 'roll-50x30'>('a4-3x8');
  return (
    <Dialog
      title={t('catalog.labels')}
      onClose={onClose}
      footer={<button className="btn btn-primary" onClick={() => void act(async () => { await call('print.labels', { items: itemIds.map((itemId) => ({ itemId, copies: Number(copies) || 1 })), layout, priceLevelId }); onClose(); }, t('common.done'))}>{t('common.print')}</button>}
    >
      <Field label={t('catalog.copies')}><input className="input num" value={copies} onChange={(e) => setCopies(e.target.value)} /></Field>
      <Field label={t('catalog.layout')} className="mt-2">
        <select className="input" value={layout} onChange={(e) => setLayout(e.target.value as typeof layout)}>
          <option value="a4-3x8">A4 (3 × 8)</option>
          <option value="roll-50x30">50 × 30 mm</option>
        </select>
      </Field>
    </Dialog>
  );
}
