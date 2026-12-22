import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state';
import { expiryMs, expiryText, parseQty, qty as fmtQty, serialList } from '../lib/format';
import { Callout, Empty, isDialogOpen, useToast } from './ui';
import { Icon } from './icons';
import { ItemSearch, itemDetail, type ItemDetail } from './pickers';
import { trackingStock, type TrackingStock } from './tracking';
import { scanFeedback } from '../lib/sound';
import { useScanner } from '../lib/scanner';

export interface ItemLine {
  itemId: string;
  code: string;
  name: string;
  units: ItemDetail['units'];
  unitId: string;
  qty: string;
  value: string;
  trackBatches: boolean;
  trackSerials: boolean;
  batchNo: string;
  /** yyyy-mm-dd, as the date input gives it. */
  expiry: string;
  /** Serial numbers, one per line. */
  serials: string;
}

/** Tracking fields for the main process, from what was typed on a line. */
export function lineTracking(l: ItemLine) {
  return {
    batchNo: l.trackBatches ? l.batchNo.trim() || null : null,
    expiryDate: l.trackBatches ? expiryMs(l.expiry) : null,
    serials: l.trackSerials ? serialList(l.serials) : null,
  };
}

/** A new line for an item, in its base unit unless `unitId` says otherwise (e.g. a carton's barcode). */
export async function lineFor(itemId: string, unitId?: string): Promise<ItemLine> {
  const d = await itemDetail(itemId, true);
  return { itemId: d.item.id, code: d.item.code, name: d.item.nameAr, units: d.units, unitId: unitId ?? d.units.find((u) => u.isBase)?.id ?? '', qty: '1', value: '', trackBatches: d.item.trackBatches, trackSerials: d.item.trackSerials, batchNo: '', expiry: '', serials: '' };
}

/**
 * Put an item on the list. One that is already there in the same unit counts one more, like the sale screen;
 * a line with a batch or serial numbers is one delivery of its own, so those always start a new line (T82).
 */
export function addLine(lines: readonly ItemLine[], line: ItemLine): { lines: ItemLine[]; index: number } {
  const i = line.trackBatches || line.trackSerials ? -1 : lines.findIndex((l) => l.itemId === line.itemId && l.unitId === line.unitId);
  const q = i >= 0 ? parseQty(lines[i]!.qty) : null;
  if (i < 0 || q === null) return { lines: [...lines, line], index: lines.length };
  return { lines: lines.map((l, j) => (j === i ? { ...l, qty: fmtQty(q + 1000) } : l)), index: i };
}

/** Pieces on a line (absolute), or null when the quantity is not a whole number of pieces. */
function piecesOf(l: ItemLine): number | null {
  const q = parseQty(l.qty.trim().replace(/^-/, ''));
  if (!q) return 0;
  const factor = l.units.find((u) => u.id === l.unitId)?.factorE3 ?? 1000;
  const base = (BigInt(q) * BigInt(factor)) / 1000n;
  return base % 1000n === 0n ? Number(base / 1000n) : null;
}

/**
 * The item-line editor used by purchases and stock documents: a search box over a table of lines.
 * Items that track batches or serial numbers get a second row for them. `direction` says whether
 * the document brings goods in ('in': a batch number is required), takes them out ('out': the
 * batch can be left empty for the first to expire), or either ('signed': adjustments).
 * With `onCreate`, an item that is not in the catalog yet can be added from here (purchases, T69).
 */
export function ItemLines({ lines, onChange, valueLabel, showUnit = true, showValue = true, emptyText, direction = 'in', warehouseId = null, hint, onCreate, valueRequired, lineTotal }: { /** Mark an empty value in red: a purchase line needs its cost (T82). */ valueRequired?: boolean; /** The line's total, shown in a last column. */ lineTotal?: (line: ItemLine) => string; lines: ItemLine[]; onChange: (l: ItemLine[]) => void; valueLabel: string; showUnit?: boolean; showValue?: boolean; emptyText?: string; direction?: 'in' | 'out' | 'signed'; warehouseId?: string | null; /** Shown under a line's value input (e.g. the last purchase cost). */ hint?: (line: ItemLine, index: number) => ReactNode; /** Open the new-item window, with the text that found nothing (or ''). */ onCreate?: (text: string) => void }) {
  const { t } = useTranslation();
  const { fmt, settings } = useApp();
  const toast = useToast();
  const [err, setErr] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchScan = useRef<((code: string) => void) | null>(null);
  const qtyRefs = useRef<(HTMLInputElement | null)[]>([]);
  const valueRefs = useRef<(HTMLInputElement | null)[]>([]);
  const latest = useRef(lines);
  latest.current = lines;
  const scanSetting = settings?.device.scanSound;
  // A scan adds the item whatever has the focus (T81); a window on top (the new item) takes its own.
  useScanner({ mode: () => (isDialogOpen() ? 'native' : 'take'), onScan: (code) => searchScan.current?.(code) });
  // Batches and serials in stock in the document's warehouse, per tracked item.
  const [stock, setStock] = useState<Record<string, TrackingStock>>({});
  const trackedIds = [...new Set(lines.filter((l) => l.trackBatches || l.trackSerials).map((l) => l.itemId))].sort().join(',');
  useEffect(() => {
    if (!trackedIds) return;
    let live = true;
    void Promise.all(trackedIds.split(',').map(async (id) => [id, await trackingStock(id, warehouseId)] as const)).then((pairs) => {
      if (live) setStock(Object.fromEntries(pairs));
    });
    return () => {
      live = false;
    };
  }, [trackedIds, warehouseId]);

  const add = async (hit: { itemId: string; unitId?: string }) => {
    try {
      const line = await lineFor(hit.itemId, hit.unitId);
      // Read the list again: another scan may have landed while this item loaded.
      const r = addLine(latest.current, line);
      latest.current = r.lines;
      onChange(r.lines);
      if (r.index < r.lines.length - 1 || r.lines[r.index] !== line) toast(t('stock.addedToLine', { name: line.name, qty: r.lines[r.index]?.qty ?? '' }), 'info');
    } catch (e) {
      setErr(String(e));
    }
  };
  const set = (i: number, patch: Partial<ItemLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const cols = 3 + (showUnit ? 1 : 0) + (showValue ? 1 : 0) + (lineTotal ? 1 : 0);
  /** Enter walks quantity → cost → the search box, ready for the next item. */
  const next = (e: React.KeyboardEvent, to: HTMLInputElement | null | undefined) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    (to ?? searchRef.current)?.focus();
  };
  return (
    <div>
      <div className="border-b border-ink-100 p-3">
        <div className="flex gap-2">
          <div className="min-w-0 flex-1"><ItemSearch inputRef={searchRef} scanRef={searchScan} autoFocus placeholder={t('sale.scan')} onPick={(h) => void add(h)} onNotFound={() => scanFeedback('error', scanSetting)} onCreate={onCreate} /></div>
          {onCreate && <button type="button" className="btn shrink-0" onClick={() => onCreate('')}><Icon name="plus" />{t('purchases.newItem')}</button>}
        </div>
        {err && <div className="mt-2"><Callout tone="red">{err}</Callout></div>}
      </div>
      {lines.length === 0 ? (
        <Empty icon="scan" text={emptyText ?? t('stock.emptyLines')} />
      ) : (
        <table className="tbl">
          <thead><tr><th className="w-10 text-center">#</th><th>{t('sale.item')}</th>{showUnit && <th className="w-36">{t('common.unit')}</th>}<th className="w-28">{t('common.qty')}</th>{showValue && <th className="w-36">{valueLabel}</th>}{lineTotal && <th className="w-28 text-end">{t('sale.lineTotal')}</th>}<th className="w-12" /></tr></thead>
          <tbody>
            {lines.map((l, i) => {
              const tracked = l.trackBatches || l.trackSerials;
              return (
                <Fragment key={i}>
                  <tr className={`group ${tracked ? '[&>td]:border-b-0' : ''}`}>
                    <td className="num text-center text-xs text-ink-400">{i + 1}</td>
                    <td>
                      <div className="font-semibold text-ink-900">{l.name}</div>
                      <div className="num text-xs text-ink-500">{l.code}</div>
                    </td>
                    {showUnit && (
                      <td>
                        {l.units.length > 1 ? (
                          <select className="input input-sm" value={l.unitId} onChange={(e) => set(i, { unitId: e.target.value })}>
                            {l.units.map((u) => <option key={u.id} value={u.id}>{u.nameAr}</option>)}
                          </select>
                        ) : (
                          <span className="text-ink-600">{l.units[0]?.nameAr}</span>
                        )}
                      </td>
                    )}
                    <td><input className="input input-sm num text-center" aria-label={t('common.qty')} ref={(el) => { qtyRefs.current[i] = el; }} value={l.qty} onFocus={(e) => e.target.select()} onChange={(e) => set(i, { qty: e.target.value })} onKeyDown={(e) => next(e, showValue ? valueRefs.current[i] : null)} /></td>
                    {showValue && <td><input ref={(el) => { valueRefs.current[i] = el; }} className={`input input-sm num text-center ${valueRequired && l.value.trim() === '' ? '!border-red-400 bg-red-50/50' : ''}`} aria-label={valueLabel} aria-invalid={valueRequired && l.value.trim() === ''} value={l.value} onFocus={(e) => e.target.select()} onChange={(e) => set(i, { value: e.target.value })} onKeyDown={(e) => next(e, null)} />{hint?.(l, i)}</td>}
                    {lineTotal && <td className="num text-end font-semibold">{lineTotal(l)}</td>}
                    <td><button className="btn btn-ghost btn-sm btn-icon opacity-60 group-hover:opacity-100 hover:!text-red-600" aria-label={t('common.delete')} onClick={() => onChange(lines.filter((_, j) => j !== i))}><Icon name="trash" /></button></td>
                  </tr>
                  {tracked && (
                    <tr>
                      <td />
                      <td colSpan={cols - 1} className="pt-0">
                        <TrackingRow line={l} stock={stock[l.itemId] ?? null} index={i} direction={direction} onChange={(patch) => set(i, patch)} fmtQty={(e3) => fmtQty(e3, fmt)} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TrackingRow({ line: l, stock, index, direction, onChange, fmtQty }: { line: ItemLine; stock: TrackingStock | null; index: number; direction: 'in' | 'out' | 'signed'; onChange: (patch: Partial<ItemLine>) => void; fmtQty: (e3: number) => string }) {
  const { t } = useTranslation();
  const outgoing = direction === 'out' || (direction === 'signed' && l.qty.trim().startsWith('-'));
  const batches = stock?.batches ?? [];
  const listId = `batches-${index}`;
  const pieces = piecesOf(l);
  const got = serialList(l.serials).length;
  const pickBatch = (batchNo: string) => {
    const known = batches.find((b) => b.batchNo === batchNo);
    onChange({ batchNo, ...(known && known.expiryDate !== null ? { expiry: expiryText(known.expiryDate) } : {}) });
  };
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-lg bg-ink-25 px-3 py-2">
      {l.trackBatches && (
        <>
          <label className="block">
            <span className="mb-0.5 block text-[11px] font-semibold text-ink-500">{t('track.batch')}</span>
            <input className="input input-sm num w-40" list={listId} placeholder={outgoing ? t('track.firstToExpire') : t('track.newBatch')} value={l.batchNo} onChange={(e) => pickBatch(e.target.value)} />
            <datalist id={listId}>
              {batches.map((b) => <option key={b.batchNo} value={b.batchNo}>{`${expiryText(b.expiryDate)} · ${fmtQty(b.qtyE3)}`}</option>)}
            </datalist>
          </label>
          <label className="block">
            <span className="mb-0.5 block text-[11px] font-semibold text-ink-500">{t('track.expiry')}</span>
            <input className="input input-sm num w-40" type="date" value={l.expiry} onChange={(e) => onChange({ expiry: e.target.value })} />
          </label>
        </>
      )}
      {l.trackSerials && (
        <label className="block min-w-64 flex-1">
          <span className="mb-0.5 flex items-center gap-2 text-[11px] font-semibold text-ink-500">
            {t('track.serials')}
            {pieces !== null && <span className={`num ${got === pieces ? 'text-emerald-700' : 'text-amber-700'}`}>{t('track.count', { got, need: pieces })}</span>}
          </span>
          <textarea className="input num text-[13px]" dir="ltr" rows={Math.min(4, Math.max(2, got + 1))} placeholder={t('track.serialsHint')} value={l.serials} onChange={(e) => onChange({ serials: e.target.value })} />
          {outgoing && stock && stock.serials.length > 0 && (
            <div className="mt-1 flex max-h-16 flex-wrap gap-1 overflow-auto">
              {stock.serials.filter((s) => !serialList(l.serials).includes(s)).slice(0, 100).map((s) => (
                <button key={s} type="button" className="num rounded border border-ink-200 bg-white px-1.5 py-0.5 text-[11px] hover:border-brand-300 hover:bg-brand-50" dir="ltr" onClick={() => onChange({ serials: [...serialList(l.serials), s].join('\n') })}>{s}</button>
              ))}
            </div>
          )}
        </label>
      )}
    </div>
  );
}
