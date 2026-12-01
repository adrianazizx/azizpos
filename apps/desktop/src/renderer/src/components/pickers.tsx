import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { qty, unitPrice } from '../lib/format';
import { Dialog } from './ui';

export interface ItemHit {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  active: boolean;
  stockQtyE3: number;
  basePrice: { currency: 'USD' | 'SYP'; priceE4: number } | null;
}

export interface ItemDetail {
  item: { id: string; code: string; nameAr: string; nameEn: string | null; categoryId: string | null; taxBps: number; minQtyE3: number | null; maxQtyE3: number | null; active: boolean; trackBatches: boolean; trackSerials: boolean; notes: string | null };
  units: { id: string; nameAr: string; nameEn: string | null; factorE3: number; isBase: boolean; barcodes: string[] }[];
  prices: { id: string; unitId: string; priceLevelId: string; currency: 'USD' | 'SYP'; priceE4: number }[];
  stockQtyE3: number;
}

const unitCache = new Map<string, ItemDetail>();
export async function itemDetail(id: string, fresh = false): Promise<ItemDetail> {
  if (!fresh && unitCache.has(id)) return unitCache.get(id) as ItemDetail;
  const d = await call<ItemDetail>('catalog.get', { id });
  unitCache.set(id, d);
  return d;
}
export const forgetItem = (id: string) => unitCache.delete(id);

/** Search box with keyboard-navigable results. Enter on an exact barcode picks immediately. */
export function ItemSearch({ onPick, placeholder, autoFocus, priceLevelId, inputRef }: { onPick: (hit: { itemId: string; unitId?: string }) => void; placeholder: string; autoFocus?: boolean; priceLevelId?: string | null; inputRef?: React.RefObject<HTMLInputElement | null> }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ItemHit[]>([]);
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    const h = setTimeout(() => {
      void call<ItemHit[]>('catalog.search', { query: q, limit: 30, priceLevelId: priceLevelId ?? null }).then((r) => {
        setHits(r);
        setSel(0);
        setOpen(true);
      });
    }, 120);
    return () => clearTimeout(h);
  }, [q, priceLevelId]);

  const pick = (h: ItemHit) => {
    onPick({ itemId: h.id });
    setQ('');
    setHits([]);
    setOpen(false);
  };

  // Scanners type very fast: take the text and clear the box at once, then process scans
  // strictly in order so no scan is lost or reordered while a lookup is still running.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const enter = () => {
    const text = q.trim();
    if (!text) return;
    const highlighted = hits[sel];
    setQ('');
    setHits([]);
    setOpen(false);
    queue.current = queue.current.then(async () => {
      const exact = await call<{ itemId: string; unitId: string }[]>('catalog.barcode', { code: text });
      if (exact.length === 1 && exact[0]) onPick(exact[0]);
      else if (highlighted) onPick({ itemId: highlighted.id });
      else setQ(text); // nothing matched: give the text back so the cashier can see it
    }).catch(() => undefined);
  };

  return (
    <div className="relative">
      <input
        ref={ref}
        className="input py-2.5 text-base"
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            enter();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSel((s) => Math.min(s + 1, hits.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((s) => Math.max(s - 1, 0));
          } else if (e.key === 'Escape') {
            setQ('');
            setOpen(false);
          }
        }}
      />
      {open && hits.length > 0 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          {hits.map((h, i) => (
            <button key={h.id} onMouseDown={() => pick(h)} className={`flex w-full items-center gap-3 px-3 py-2 text-start text-sm ${i === sel ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}>
              <span className="w-24 shrink-0 text-xs text-slate-500">{h.code}</span>
              <span className="flex-1">{fmt.lang === 'en' && h.nameEn ? h.nameEn : h.nameAr}</span>
              <span className="num text-xs text-slate-500">{t('sale.stock')}: {qty(h.stockQtyE3, fmt)}</span>
              {h.basePrice && <span className="num w-28 text-end font-semibold">{unitPrice(h.basePrice.currency, h.basePrice.priceE4, fmt)}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface PartyRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  kind: 'customer' | 'supplier' | 'both';
  phone: string | null;
  creditLimitUsd: number | null;
  balances: { currency: 'USD' | 'SYP'; ledger: 'receivable' | 'payable'; amount: number; usd: number }[];
}

export function PartyPicker({ kind, onPick, onClose }: { kind: 'customer' | 'supplier' | null; onPick: (p: PartyRow | null) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<PartyRow[]>([]);
  const [sel, setSel] = useState(0);
  useEffect(() => {
    const h = setTimeout(() => void call<PartyRow[]>('parties.list', { query: q, kind, limit: 50 }).then((r) => { setRows(r); setSel(0); }), 100);
    return () => clearTimeout(h);
  }, [q, kind]);
  return (
    <Dialog title={kind === 'supplier' ? t('purchases.supplier') : t('sale.customer')} onClose={onClose} wide>
      <input
        className="input mb-2"
        autoFocus
        placeholder={t('common.search')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, rows.length - 1));
          if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0));
          if (e.key === 'Enter' && rows[sel]) onPick(rows[sel]);
        }}
      />
      <div className="max-h-96 overflow-auto">
        <button className="w-full px-3 py-2 text-start text-sm text-slate-500 hover:bg-slate-50" onClick={() => onPick(null)}>{t('sale.noCustomer')}</button>
        {rows.map((p, i) => (
          <button key={p.id} onClick={() => onPick(p)} className={`flex w-full gap-3 px-3 py-2 text-start text-sm ${i === sel ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}>
            <span className="w-20 text-xs text-slate-500">{p.code}</span>
            <span className="flex-1">{p.nameAr}</span>
            <span className="text-xs text-slate-500">{p.phone}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
