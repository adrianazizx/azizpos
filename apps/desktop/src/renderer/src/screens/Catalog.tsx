import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { parseDecimal } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { parseQty, parseUnitPrice, qty as fmtQty, unitPrice, unitPriceInput } from '../lib/format';
import { Badge, Check, Dialog, Empty, Field, SearchInput, Segmented, SortTh, Toolbar, currencyMark, useAction, useConfirm, useToast, useWithApproval, type SortState } from '../components/ui';
import { Icon } from '../components/icons';
import { forgetItem, itemDetail, type ItemDetail, type ItemHit } from '../components/pickers';
import { LabelsDialog } from '../components/labels';
import { ChangeBadge, CostStrip, CostTab, MarginCell, MarginHint, SalesTab, pricingCostE4 } from '../components/costs';
import { DocumentDialog } from './DocumentDialog';
import { BarcodeTaken, splitBarcodes, useBarcodeCheck } from '../components/barcodeCheck';
import type { CostSummary, ItemCostDetail } from '../../../shared/costs';

interface Category {
  id: string;
  parentId: string | null;
  nameAr: string;
  nameEn: string | null;
  /** The number in front of its new items' codes (T69); null until first needed. */
  code: string | null;
  sort: number;
}
/** "3 — Food": a category with its number, where one is chosen. */
const categoryLabel = (c: Category) => (c.code ? `${c.code} — ${c.nameAr}` : c.nameAr);
interface Level {
  id: string;
  nameAr: string;
  nameEn: string;
}

type StockFilter = 'all' | 'low' | 'negative' | 'inactive';
type SortKey = 'code' | 'name' | 'stock';

export function Catalog() {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [stock, setStock] = useState<StockFilter>('all');
  const [sort, setSort] = useState<SortState<SortKey> | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [rows, setRows] = useState<ItemHit[]>([]);
  const [count, setCount] = useState(0);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [cats, setCats] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const [labelsQr, setLabelsQr] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [costs, setCosts] = useState<Map<string, CostSummary>>(new Map());
  const retail = String(settings?.shop['sales.defaultPriceLevelId'] ?? '');
  const seeCost = can('cost.view');

  const filtered = !!categoryId || stock !== 'all';
  const load = useCallback(() => {
    void call<ItemHit[]>('catalog.list', { query: q, limit: 300, includeInactive: true, priceLevelId: retail, categoryId: categoryId || null, stock: stock === 'all' ? null : stock, sort: sort?.key ?? null, desc: sort?.desc ?? false }).then(setRows);
    void call<number>('catalog.count').then(setCount);
  }, [q, retail, categoryId, stock, sort]);
  useEffect(() => void call<Category[]>('categories.list').then(setCategories), [cats]);
  useEffect(() => {
    const h = setTimeout(load, 150);
    return () => clearTimeout(h);
  }, [load]);
  useEffect(() => {
    if (!seeCost || rows.length === 0) return setCosts(new Map());
    void call<CostSummary[]>('costs.summary', { itemIds: rows.map((r) => r.id) }).then((list) => setCosts(new Map(list.map((c) => [c.itemId, c]))));
  }, [rows, seeCost]);

  const toggle = (id: string, on: boolean) => {
    const s = new Set(selected);
    if (on) s.add(id);
    else s.delete(id);
    setSelected(s);
  };
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));

  return (
    <div className="mx-auto max-w-7xl">
      <Toolbar>
        <SearchInput className="min-w-48 max-w-80 flex-1" value={q} onChange={setQ} placeholder={t('catalog.searchPlaceholder')} autoFocus />
        <select className="input w-40" aria-label={t('catalog.category')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">{t('catalog.allCategories')}</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{fmt.lang === 'en' && c.nameEn ? c.nameEn : c.nameAr}</option>)}
        </select>
        <Segmented<StockFilter>
          label={t('catalog.stock')}
          value={stock}
          onChange={setStock}
          options={[['all', t('common.all')], ['low', t('catalog.filterLow')], ['negative', t('catalog.filterNegative')], ['inactive', t('common.inactive')]]}
        />
        <Badge>{filtered || q ? t('catalog.shown', { n: rows.length }) : t('catalog.count', { n: count })}</Badge>
        <div className="ms-auto flex items-center gap-2">
          {selected.size > 0 && (
            <>
              <span className="text-[13px] text-ink-500">{t('catalog.selected', { n: selected.size })}</span>
              <button className="btn" onClick={() => { setLabelsQr(false); setLabels([...selected]); }}><Icon name="printer" />{t('catalog.labels')}</button>
            </>
          )}
          {can('catalog.edit') && <button className="btn" onClick={() => setCats(true)}><Icon name="grid" />{t('catalog.categories')}</button>}
          {can('catalog.edit') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" />{t('catalog.newItem')}</button>}
        </div>
      </Toolbar>
      <div className="card-flush">
        {rows.length === 0 ? (
          q || filtered ? <Empty icon="search" text={t('common.none')} /> : <Empty icon="box" text={t('catalog.empty')} hint={t('catalog.emptyHint')} action={can('catalog.edit') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" />{t('catalog.newItem')}</button>} />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th className="w-10"><input type="checkbox" className="size-4 accent-brand-600" checked={allSelected} onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
                <SortTh k="code" sort={sort} onSort={setSort} className="w-28">{t('common.code')}</SortTh>
                <SortTh k="name" sort={sort} onSort={setSort}>{t('common.name')}</SortTh>
                <SortTh k="stock" sort={sort} onSort={setSort} className="w-32 text-end">{t('catalog.stock')}</SortTh>
                <th className="w-36 text-end">{t('common.price')}</th>
                {seeCost && <th className="w-44 text-end">{t('costs.lastCost')}</th>}
                {seeCost && <th className="w-24 text-end">{t('costs.margin')}</th>}
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`row-link group ${selected.has(r.id) ? 'sel' : ''} ${r.active ? '' : 'text-ink-400 [&_td]:bg-ink-25'}`} onClick={() => setEditing(r.id)}>
                  <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="size-4 accent-brand-600" checked={selected.has(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} /></td>
                  <td className="num text-ink-500">{r.code}</td>
                  <td>
                    {/* Each name in its own <bdi>, spaced by the flex gap (a margin on an English <bdi> would land on its own left). */}
                    <div className="flex min-w-0 items-baseline gap-2">
                      <bdi className={`font-semibold ${r.active ? 'text-ink-900' : 'text-ink-500'}`}>{r.nameAr}</bdi>
                      {r.nameEn && <bdi className="truncate text-xs text-ink-400">{r.nameEn}</bdi>}
                      {!r.active && <Badge>{t('common.inactive')}</Badge>}
                    </div>
                  </td>
                  <td className="text-end">
                    {/* Red below zero, amber at or under the item's minimum. */}
                    <span title={r.minQtyE3 !== null ? `${t('catalog.minQty')}: ${fmtQty(r.minQtyE3, fmt)}` : undefined} className={`num font-semibold ${r.stockQtyE3 < 0 ? 'text-red-600' : r.minQtyE3 !== null && r.stockQtyE3 <= r.minQtyE3 ? 'rounded bg-amber-50 px-1.5 text-amber-700' : r.stockQtyE3 === 0 ? 'text-ink-400' : 'text-ink-800'}`}>{fmtQty(r.stockQtyE3, fmt)}</span>
                  </td>
                  <td className="num text-end font-semibold">{r.basePrice ? unitPrice(r.basePrice.currency, r.basePrice.priceE4, fmt) : <span className="text-ink-300">—</span>}</td>
                  {seeCost && (() => {
                    const c = costs.get(r.id);
                    const ce = pricingCostE4(c);
                    return (
                      <>
                        <td className="text-end">
                          {ce === null ? <span className="text-ink-300">—</span> : <span className="inline-flex items-center gap-1.5"><ChangeBadge value={c?.changeBps} /><span className="num text-ink-700">{unitPrice('USD', ce, fmt)}</span></span>}
                        </td>
                        <td className="text-end"><MarginCell price={r.basePrice ? { currency: r.basePrice.currency, e4: r.basePrice.priceE4 } : null} costE4={ce} /></td>
                      </>
                    );
                  })()}
                  <td><Icon name="chevronRight" className="size-4 text-ink-300 opacity-0 group-hover:opacity-100" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && <ItemEditor key={editing} id={editing === 'new' ? null : editing} useExisting={{ label: t('catalog.openThisItem'), onUse: (itemId) => setEditing(itemId) }} onClose={() => setEditing(null)} onSaved={(savedId, print) => { setEditing(null); load(); if (print) { setLabelsQr(print === 'qr'); setLabels([savedId]); } }} />}
      {cats && <CategoriesDialog onClose={() => setCats(false)} />}
      {labels.length > 0 && <LabelsDialog items={labels.map((itemId) => ({ itemId }))} priceQr={labelsQr} onClose={() => setLabels([])} />}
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

/** The category the last new item went into: a delivery is often one kind of goods, item after item. */
let lastCategory = '';

/**
 * The item window. A new item opens as a short form (category, name, barcode, price, and with `askCost` what it
 * cost; T89) that Enter walks through; "All details" shows everything. It chooses its category first; its code then fills in from the
 * category ("3-0001") and can still be typed over. Barcodes another item already has are shown
 * with that item, and `useExisting` offers it instead (on Purchases: put it on the invoice) (T69).
 */
export function ItemEditor({ id, onClose, onSaved, initial, useExisting, askCost }: { id: string | null; onClose: () => void; /** `cost`: what was typed in the short form's cost box, for the invoice line. */ onSaved: (id: string, print?: 'label' | 'qr', cost?: string) => void; /** Purchases: also ask what it cost, in this currency (its mark). */ askCost?: string; initial?: { barcode?: string; nameAr?: string }; useExisting?: { label: string; onUse: (itemId: string, unitId: string) => void } }) {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [cats, setCats] = useState<Category[]>([]);
  const [levels, setLevels] = useState<Level[]>([]);
  // codeAuto: the code shown is the one the category gives (a new item, not typed over).
  const [f, setF] = useState({ code: '', codeAuto: !id, nameAr: initial?.nameAr ?? '', nameEn: '', categoryId: '', tax: '0', minQty: '', maxQty: '', active: true, trackBatches: false, trackSerials: false, notes: '' });
  const [units, setUnits] = useState<UnitDraft[]>([{ nameAr: 'قطعة', nameEn: 'Piece', factor: '1', isBase: true, barcodes: initial?.barcode ?? '' }]);
  // prices[unitIndex][levelId] = { currency, text }
  const [prices, setPrices] = useState<Record<number, Record<string, { currency: 'USD' | 'SYP'; text: string }>>>({});
  const [stock, setStock] = useState<number | null>(null);
  const [cost, setCost] = useState<ItemCostDetail | null>(null);
  const [tab, setTab] = useState<'item' | 'cost' | 'sales'>('item');
  // A purchase or sale opened from the cost tabs, over this window (T68).
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const [full, setFull] = useState(!!id);
  const [buyCost, setBuyCost] = useState('');
  const formRef = useRef<HTMLDivElement>(null);
  const showBatch = !!settings?.shop['catalog.showBatchFields'];
  const showSerial = !!settings?.shop['catalog.showSerialFields'];

  useEffect(() => {
    void call<Category[]>('categories.list').then(setCats);
    void call<Level[]>('priceLevels.list').then(setLevels);
    if (!id) return;
    void itemDetail(id, true).then((d: ItemDetail) => {
      const it = d.item;
      setF({ code: it.code, codeAuto: false, nameAr: it.nameAr, nameEn: it.nameEn ?? '', categoryId: it.categoryId ?? '', tax: String(it.taxBps / 100), minQty: it.minQtyE3 === null ? '' : fmtQty(it.minQtyE3), maxQty: it.maxQtyE3 === null ? '' : fmtQty(it.maxQtyE3), active: it.active, trackBatches: it.trackBatches, trackSerials: it.trackSerials, notes: it.notes ?? '' });
      setUnits(d.units.map((u) => ({ id: u.id, nameAr: u.nameAr, nameEn: u.nameEn ?? '', factor: fmtQty(u.factorE3), isBase: u.isBase, barcodes: u.barcodes.join(', ') })));
      const p: typeof prices = {};
      d.units.forEach((u, i) => {
        p[i] = {};
        for (const pr of d.prices.filter((x) => x.unitId === u.id)) (p[i] as Record<string, { currency: 'USD' | 'SYP'; text: string }>)[pr.priceLevelId] = { currency: pr.currency, text: unitPriceInput(pr.currency, pr.priceE4, fmt) };
      });
      setPrices(p);
      setStock(d.stockQtyE3);
    });
    if (can('cost.view')) void call<ItemCostDetail>('costs.item', { id }).then(setCost);
  }, [id, fmt]);

  const save = (print?: 'label' | 'qr') =>
    act(async () => {
      const item = {
        id,
        // Still the category's code: left to the main process, which gives the next one (T69).
        code: !id && f.codeAuto ? null : f.code,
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
        units: units.map((u) => ({ id: u.id ?? null, nameAr: u.nameAr, nameEn: u.nameEn || null, factorE3: parseQty(u.factor) ?? 1000, isBase: u.isBase, barcodes: splitBarcodes(u.barcodes) })),
        prices: Object.entries(prices).flatMap(([ui, byLevel]) =>
          Object.entries(byLevel)
            .filter(([, p]) => p.text.trim() !== '')
            .map(([levelId, p]) => ({ unitIndex: Number(ui), priceLevelId: levelId, currency: p.currency, priceE4: parseUnitPrice(p.text, p.currency, fmt) ?? 0 })),
        ),
      };
      const savedId = await withApproval((tok) => call<string>('catalog.save', { item, approvalToken: tok.approvalToken ?? null }));
      if (id) forgetItem(id);
      else lastCategory = f.categoryId;
      onSaved(savedId, print, buyCost.trim() || undefined);
    }, t('common.saved'));

  const generate = (i: number) =>
    act(async () => {
      const code = await call<string>('catalog.generateBarcode');
      setUnits((us) => us.map((x, j) => (j === i ? { ...x, barcodes: x.barcodes.trim() ? `${x.barcodes.trim()}, ${code}` : code } : x)));
    });

  const confirm = useConfirm();
  const toast = useToast();
  const remove = () =>
    act(async () => {
      if (!id) return;
      if (!(await confirm({ title: t('catalog.deleteTitle'), body: t('catalog.deleteBody', { name: f.nameAr }), confirmLabel: t('common.delete'), danger: true }))) return;
      const r = await call<'deleted' | 'deactivated'>('catalog.delete', { id });
      if (r === 'deactivated') toast(t('catalog.deactivated'), 'info');
      onSaved(id);
    });

  const setPrice = (ui: number, levelId: string, patch: Partial<{ currency: 'USD' | 'SYP'; text: string }>) =>
    setPrices((p) => ({ ...p, [ui]: { ...(p[ui] ?? {}), [levelId]: { currency: 'USD', text: '', ...(p[ui]?.[levelId] ?? {}), ...patch } } }));
  const setUnit = (i: number, patch: Partial<UnitDraft>) => setUnits(units.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const levelName = (l: Level) => (fmt.lang === 'en' ? l.nameEn : l.nameAr);

  const editable = can('catalog.edit');
  const baseUnit = units.find((u) => u.isBase)?.nameAr ?? '';
  const costE4 = pricingCostE4(cost?.summary);
  const isNew = !id;
  const check = useBarcodeCheck(units.map((u) => u.barcodes), id);
  const blocked = (isNew && !f.categoryId) || !f.nameAr.trim() || check.clash;
  const chooseCategory = (categoryId: string) => {
    setF((x) => ({ ...x, categoryId, ...(x.codeAuto ? { code: '' } : {}) }));
    if (!isNew || !categoryId) return;
    void call<string>('catalog.nextCode', { categoryId })
      .then((code) => setF((x) => (x.codeAuto && x.categoryId === categoryId ? { ...x, code } : x)))
      .catch(() => undefined);
  };
  // Start in the category of the item before it, when that one still exists.
  useEffect(() => {
    if (isNew && !f.categoryId && lastCategory && cats.some((c) => c.id === lastCategory)) {
      chooseCategory(lastCategory);
      // Not when someone is already typing: on a slow PC the rest of a barcode went into the name.
      const typing = document.activeElement instanceof HTMLInputElement && !!formRef.current?.contains(document.activeElement);
      if (!typing) formRef.current?.querySelector<HTMLInputElement>('[data-step]')?.focus();
    }
  }, [cats]);
  /** Enter in the short form goes to the next box; after the last one it saves. */
  const walk = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const boxes = [...(formRef.current?.querySelectorAll<HTMLInputElement>('[data-step]') ?? [])];
    const to = boxes[boxes.indexOf(e.currentTarget) + 1];
    if (to) to.focus();
    else if (!blocked && f.nameAr.trim()) void save();
  };
  const retailId = String(settings?.shop['sales.defaultPriceLevelId'] ?? '');
  const retail = levels.find((l) => l.id === retailId) ?? levels[0];
  const retailPrice = (retail && prices[0]?.[retail.id]) ?? { currency: 'USD' as const, text: '' };
  // A category added from here (a new shop has none, and Purchases has no Categories button).
  const [newCat, setNewCat] = useState<string | null>(null);
  const addCategory = () =>
    act(async () => {
      const nameAr = (newCat ?? '').trim();
      if (!nameAr) return;
      const categoryId = await call<string>('categories.save', { nameAr });
      setCats(await call<Category[]>('categories.list'));
      setNewCat(null);
      chooseCategory(categoryId);
    });
  // Category first: a new item's code comes from it (T69).
  const categoryField = (
    <Field label={isNew ? `${t('catalog.category')} *` : t('catalog.category')} className="col-span-3">
      {newCat === null ? (
        <div className="flex gap-1.5">
          <select className="input min-w-0 flex-1" aria-label={t('catalog.category')} value={f.categoryId} onChange={(e) => chooseCategory(e.target.value)} autoFocus={isNew}>
            {isNew ? <option value="" disabled>{t('catalog.categoryFirst')}</option> : <option value="">{t('common.none')}</option>}
            {cats.map((c) => <option key={c.id} value={c.id}>{categoryLabel(c)}</option>)}
          </select>
          {editable && <button type="button" className="btn shrink-0" onClick={() => setNewCat('')}><Icon name="plus" />{t('catalog.newCategory')}</button>}
        </div>
      ) : (
        <div className="flex gap-1.5">
          <input className="input min-w-0 flex-1" autoFocus aria-label={t('catalog.newCategory')} placeholder={t('catalog.newCategory')} value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addCategory(); } }} />
          <button type="button" className="btn btn-primary shrink-0" disabled={!newCat.trim()} onClick={() => void addCategory()}><Icon name="check" />{t('common.add')}</button>
          <button type="button" className="btn btn-ghost btn-icon shrink-0" aria-label={t('common.cancel')} onClick={() => setNewCat(null)}><Icon name="x" /></button>
        </div>
      )}
    </Field>
  );
  const codeField = (
    <Field label={t('common.code')} className="col-span-3" hint={isNew && f.categoryId ? t('catalog.codeAuto') : undefined}>
      <input className="input num" aria-label={t('common.code')} placeholder={isNew && !f.categoryId ? t('catalog.categoryFirst') : undefined} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value, codeAuto: isNew && e.target.value.trim() === '' })} autoFocus={!isNew} />
    </Field>
  );
  return (
    <Dialog
      title={id ? f.nameAr || '…' : t('catalog.newItem')}
      subtitle={id && stock !== null ? <>{t('catalog.stock')}: <b className="num text-ink-800">{fmtQty(stock, fmt)}</b></> : undefined}
      icon="box"
      onClose={onClose}
      askBeforeClose
      size={full ? 'xl' : 'lg'}
      footer={
        editable && (
          <>
            {id && <button className="btn btn-ghost me-auto !text-red-600 hover:!bg-red-50" onClick={() => void remove()}><Icon name="trash" />{t('common.delete')}</button>}
            {!full && <button className="btn btn-ghost me-auto" onClick={() => setFull(true)}><Icon name="sliders" />{t('catalog.allDetails')}</button>}
            {isNew && !f.categoryId && <span className={`text-xs text-ink-500 ${full ? 'me-auto' : ''}`}>{t('catalog.categoryFirst')}</span>}
            <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
            {full && <button className="btn" disabled={blocked} onClick={() => void save('qr')}><Icon name="grid" />{t('labels.saveAndPrintQr')}</button>}
            <button className="btn" disabled={blocked} onClick={() => void save('label')}><Icon name="printer" />{t('labels.saveAndPrint')}</button>
            <button className="btn btn-primary min-w-28" disabled={blocked} onClick={() => void save()}><Icon name="check" />{t('common.save')}</button>
          </>
        )
      }
    >
      {cost && (
        <Segmented
          className="mb-5"
          value={tab}
          onChange={setTab}
          options={[
            ['item', <><Icon name="box" />{t('costs.tabItem')}</>],
            ['cost', <><Icon name="coins" />{t('costs.tabCost')}</>],
            ['sales', <><Icon name="trend" />{t('costs.tabSales')}</>],
          ]}
        />
      )}
      {cost && tab === 'cost' && <CostTab d={cost} baseUnit={baseUnit} onOpen={setOpenDoc} />}
      {cost && tab === 'sales' && <SalesTab d={cost} baseUnit={baseUnit} onOpen={setOpenDoc} />}
      {/* No supplier link from here: the party page would hide this window, still open, under Escape (T68). */}
      {openDoc && <DocumentDialog documentId={openDoc} highlightItemId={id} onClose={() => setOpenDoc(null)} />}
      {!full && (
        <div ref={formRef} className="grid grid-cols-6 gap-3" data-testid="short-item-form">
          {categoryField}
          {codeField}
          <Field label={t('common.nameAr')} className="col-span-6"><input data-step className="input input-lg" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} onKeyDown={walk} /></Field>
          <div className="col-span-6">
            <span className="label">{t('catalog.barcode')}</span>
            <div className="flex gap-1.5">
              <div className="relative min-w-0 flex-1" data-scan-native>
                <Icon name="scan" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-400" />
                <input data-step className="input num ps-9" aria-label={t('catalog.barcode')} placeholder={t('catalog.barcodeOptional')} value={units[0]?.barcodes ?? ''} onChange={(e) => setUnit(0, { barcodes: e.target.value })} onKeyDown={walk} />
              </div>
              <button type="button" className="btn shrink-0 text-brand-700" title={t('labels.generateHint')} onClick={() => void generate(0)}><Icon name="hash" />{t('labels.generate')}</button>
            </div>
            <BarcodeTaken owners={check.owners} repeated={check.repeated} action={useExisting} />
          </div>
          <Field label={retail ? levelName(retail) : t('common.price')} className={askCost ? 'col-span-2' : 'col-span-4'}>
            <div className="flex">
              <input data-step className="input num min-w-0 flex-1 rounded-e-none" aria-label={retail ? `${levelName(retail)} — ${units[0]?.nameAr ?? ''}` : t('common.price')} value={retailPrice.text} onChange={(e) => retail && setPrice(0, retail.id, { text: e.target.value })} onKeyDown={walk} />
              <select className="rounded-e-lg border border-s-0 border-ink-200 bg-ink-50 px-2 text-[13px] font-semibold text-ink-600" aria-label={t('common.currency')} value={retailPrice.currency} onChange={(e) => retail && setPrice(0, retail.id, { currency: e.target.value as 'USD' | 'SYP' })}>
                <option value="USD">{currencyMark('USD')}</option>
                <option value="SYP">{currencyMark('SYP')}</option>
              </select>
            </div>
          </Field>
          {askCost && <Field label={`${t('purchases.unitCost')} (${askCost})`} className="col-span-2"><input data-step className="input num" value={buyCost} onChange={(e) => setBuyCost(e.target.value)} onKeyDown={walk} /></Field>}
          <Field label={t('common.unit')} className="col-span-2"><input className="input" aria-label={t('catalog.unitName')} value={units[0]?.nameAr ?? ''} onChange={(e) => setUnit(0, { nameAr: e.target.value })} /></Field>
        </div>
      )}
      {full && (
      <div className={`space-y-6 ${cost && tab !== 'item' ? 'hidden' : ''}`}>
        <section>
          <h3 className="mb-3 text-[13px] font-bold text-ink-700">{t('catalog.basics')}</h3>
          <div className="grid grid-cols-6 gap-3">
            {categoryField}
            {codeField}
            <Field label={t('common.nameAr')} className="col-span-3"><input className="input" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
            <Field label={t('common.nameEn')} className="col-span-3"><input className="input" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
            <div className="col-span-6 flex items-end gap-6">
              <Check label={t('common.active')} checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
              {showBatch && <Check label={t('catalog.batch')} checked={f.trackBatches} onChange={(v) => setF({ ...f, trackBatches: v })} />}
              {showSerial && <Check label={t('catalog.serial')} checked={f.trackSerials} onChange={(v) => setF({ ...f, trackSerials: v })} />}
            </div>
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-end justify-between gap-4">
            <div>
              <h3 className="text-[13px] font-bold text-ink-700">{t('catalog.units')}</h3>
              <p className="mt-0.5 text-xs text-ink-500">{t('catalog.unitsHint')}</p>
            </div>
            <button className="btn btn-sm" onClick={() => setUnits([...units, { nameAr: 'كرتونة', nameEn: 'Carton', factor: '12', isBase: false, barcodes: '' }])}><Icon name="plus" />{t('catalog.addUnit')}</button>
          </div>
          <div className="card-flush">
            <table className="tbl">
              <thead><tr><th className="w-20 text-center">{t('catalog.base')}</th><th>{t('catalog.unitName')}</th><th className="w-32">{t('catalog.factor')}</th><th>{t('catalog.barcodes')}</th><th className="w-12" /></tr></thead>
              <tbody>
                {units.map((u, i) => (
                  <tr key={i}>
                    <td className="text-center"><input type="radio" className="size-4 accent-brand-600" aria-label={t('catalog.base')} checked={u.isBase} onChange={() => setUnits(units.map((x, j) => ({ ...x, isBase: j === i, factor: j === i ? '1' : x.factor })))} /></td>
                    <td><input className="input input-sm" aria-label={t('catalog.unitName')} value={u.nameAr} onChange={(e) => setUnit(i, { nameAr: e.target.value })} /></td>
                    <td><input className="input input-sm num text-center" aria-label={t('catalog.factor')} disabled={u.isBase} value={u.factor} onChange={(e) => setUnit(i, { factor: e.target.value })} /></td>
                    <td>
                      <div className="flex gap-1.5">
                        <div className="relative min-w-0 flex-1" data-scan-native>
                          <Icon name="scan" className="pointer-events-none absolute inset-y-0 start-2.5 my-auto size-4 text-ink-400" />
                          <input className="input input-sm num ps-8" aria-label={t('catalog.barcode')} value={u.barcodes} onChange={(e) => setUnit(i, { barcodes: e.target.value })} />
                        </div>
                        {editable && <button type="button" className="btn btn-sm shrink-0 text-brand-700" title={t('labels.generateHint')} onClick={() => void generate(i)}><Icon name="hash" />{t('labels.generate')}</button>}
                      </div>
                    </td>
                    <td>{!u.isBase && <button className="btn btn-ghost btn-sm btn-icon hover:!text-red-600" aria-label={t('common.delete')} onClick={() => setUnits(units.filter((_, j) => j !== i))}><Icon name="trash" /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <BarcodeTaken owners={check.owners} repeated={check.repeated} action={useExisting} />
        </section>

        <section>
          <h3 className="text-[13px] font-bold text-ink-700">{t('catalog.prices')}</h3>
          <p className="mt-0.5 mb-3 text-xs text-ink-500">{t('catalog.pricesHint')}{costE4 !== null && <> {t(cost?.summary.last ? 'costs.marginBasis' : 'costs.marginBasisAvg')}</>}</p>
          {cost && <div className="mb-3"><CostStrip s={cost.summary} onDetails={() => setTab('cost')} /></div>}
          <div className="card-flush">
            <table className="tbl">
              <thead><tr><th className="w-40">{t('common.unit')}</th>{levels.map((l) => <th key={l.id}>{levelName(l)}</th>)}</tr></thead>
              <tbody>
                {units.map((u, i) => (
                  <tr key={i}>
                    <td className="font-semibold">{u.nameAr || '—'}{!u.isBase && <span className="num ms-1.5 text-xs font-normal text-ink-400">×{u.factor}</span>}</td>
                    {levels.map((l) => {
                      const p = prices[i]?.[l.id] ?? { currency: 'USD' as const, text: '' };
                      return (
                        <td key={l.id}>
                          <div className="flex max-w-56">
                            <input className="input input-sm num min-w-0 flex-1 rounded-e-none" aria-label={`${levelName(l)} — ${u.nameAr}`} placeholder="—" value={p.text} onChange={(e) => setPrice(i, l.id, { text: e.target.value })} />
                            <select className="h-8 rounded-e-md border border-s-0 border-ink-200 bg-ink-50 px-2 text-[12px] font-semibold text-ink-600" aria-label={t('common.currency')} value={p.currency} onChange={(e) => setPrice(i, l.id, { currency: e.target.value as 'USD' | 'SYP' })}>
                              <option value="USD">{currencyMark('USD')}</option>
                              <option value="SYP">{currencyMark('SYP')}</option>
                            </select>
                          </div>
                          <MarginHint price={p.text.trim() ? { currency: p.currency, e4: parseUnitPrice(p.text, p.currency, fmt) ?? 0 } : null} costE4={costE4} factorE3={u.isBase ? 1000 : (parseQty(u.factor) ?? 1000)} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <details className="group rounded-xl border border-ink-150">
          <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
            <Icon name="chevronLeft" className="size-4 text-ink-400 transition group-open:-rotate-90" />
            <span className="text-[13px] font-bold text-ink-700">{t('catalog.moreOptions')}</span>
            <span className="text-xs text-ink-500">{t('catalog.moreHint')}</span>
          </summary>
          <div className="grid grid-cols-3 gap-3 border-t border-ink-100 px-4 py-4">
            <Field label={t('catalog.tax')}><input className="input num" value={f.tax} onChange={(e) => setF({ ...f, tax: e.target.value })} /></Field>
            <Field label={t('catalog.minQty')}><input className="input num" value={f.minQty} onChange={(e) => setF({ ...f, minQty: e.target.value })} /></Field>
            <Field label={t('catalog.maxQty')}><input className="input num" value={f.maxQty} onChange={(e) => setF({ ...f, maxQty: e.target.value })} /></Field>
            <Field label={t('common.notes')} className="col-span-3"><textarea className="input" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          </div>
        </details>
      </div>
      )}
    </Dialog>
  );
}

function CategoriesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const confirm = useConfirm();
  const [rows, setRows] = useState<Category[]>([]);
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const [code, setCode] = useState('');
  const load = () => void call<Category[]>('categories.list').then(setRows);
  useEffect(load, []);
  // A category's number (T69): empty on a new one gives the next number.
  const add = () => void act(async () => { await call('categories.save', { nameAr: name, parentId: parent || null, code: code || null }); setName(''); setCode(''); load(); });
  const renumber = (c: Category, typed: string) => {
    if (!typed.trim() || typed.trim() === (c.code ?? '')) return;
    void act(async () => {
      try {
        await call('categories.save', { id: c.id, nameAr: c.nameAr, nameEn: c.nameEn, parentId: c.parentId, sort: c.sort, code: typed.trim() });
      } finally {
        load();
      }
    });
  };
  return (
    <Dialog title={t('catalog.categories')} icon="grid" onClose={onClose} size="md">
      <div className="mb-4 flex gap-2">
        <input className="input num w-28 shrink-0" aria-label={t('catalog.categoryCode')} placeholder={t('catalog.categoryCodeAuto')} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name && add()} />
        <input className="input" placeholder={t('catalog.newCategory')} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name && add()} />
        <select className="input w-48" value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="">{t('catalog.parent')}</option>
          {rows.map((c) => <option key={c.id} value={c.id}>{c.nameAr}</option>)}
        </select>
        <button className="btn btn-primary" disabled={!name} onClick={add}><Icon name="plus" />{t('common.add')}</button>
      </div>
      {rows.length === 0 ? <Empty icon="grid" text={t('common.none')} /> : (
        <div className="card-flush">
          <table className="tbl">
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="group">
                  <td className="w-24">
                    <input key={c.code ?? ''} className="input input-sm num w-20" aria-label={`${t('catalog.categoryCode')} — ${c.nameAr}`} placeholder="—" defaultValue={c.code ?? ''} onBlur={(e) => renumber(c, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                  </td>
                  <td className="font-semibold">{c.nameAr}</td>
                  <td className="text-ink-500">{rows.find((p) => p.id === c.parentId)?.nameAr}</td>
                  <td className="w-12 text-end"><button className="btn btn-ghost btn-sm btn-icon opacity-0 group-hover:opacity-100 hover:!text-red-600" aria-label={t('common.delete')} onClick={() => void act(async () => { if (!(await confirm({ title: t('catalog.deleteCategoryTitle'), body: t('catalog.deleteCategoryBody', { name: c.nameAr }), confirmLabel: t('common.delete'), danger: true }))) return; await call('categories.delete', { id: c.id }); load(); })}><Icon name="trash" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
