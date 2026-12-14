/** Batch, expiry and serial-number widgets shared by the sale, return and stock screens (DECISIONS T38–T41). */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { daysToExpiry, expiryText, normalizeSerial } from '../lib/format';
import { Badge, Dialog } from './ui';
import { Icon } from './icons';

export interface BatchStock {
  batchNo: string;
  expiryDate: number | null;
  qtyE3: number;
}

export interface TrackingStock {
  batches: BatchStock[];
  serials: string[];
}

export const trackingStock = (itemId: string, warehouseId?: string | null) => call<TrackingStock>('tracking.stock', { itemId, warehouseId: warehouseId || null });

/** Amber when a batch expires within 30 days, red once it has expired. */
/** `compact`: only a warning (expired, or within 30 days), nothing for a distant date. */
export function ExpiryBadge({ expiryDate, compact }: { expiryDate: number | null; compact?: boolean }) {
  const { t } = useTranslation();
  if (expiryDate === null) return null;
  const days = daysToExpiry(expiryDate);
  if (days < 0) return <Badge tone="red" icon="alert">{t('track.expired')}{!compact && <> <span className="num">{expiryText(expiryDate)}</span></>}</Badge>;
  // Compact (a cart line): the calendar and the number of days, the words in the tooltip.
  if (days <= 30) return compact ? <span title={t('track.daysLeft', { n: days })} className="inline-flex h-5 items-center gap-1 rounded-full bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-800"><Icon name="calendar" className="size-3" /><span className="num">{days}</span></span> : <Badge tone="amber" icon="calendar">{t('track.daysLeft', { n: days })}</Badge>;
  return compact ? null : <span className="num text-xs text-ink-500">{t('track.expiry')} {expiryText(expiryDate)}</span>;
}

/**
 * Enter serial numbers one by one (a barcode scanner types the number and Enter), or pick from
 * the ones in stock. `need` fixes how many are required; without it the count sets the quantity.
 */
export function SerialDialog({ title, need, initial, inStock, onOk, onClose }: { title: string; need: number | null; initial: string[]; inStock: string[]; onOk: (serials: string[]) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [list, setList] = useState<string[]>(initial);
  const [v, setV] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const add = (raw: string) => {
    const s = normalizeSerial(raw);
    setV('');
    if (s && !list.includes(s)) setList((l) => [...l, s]);
    inputRef.current?.focus();
  };
  const available = inStock.filter((s) => !list.includes(s));
  const short = need !== null && list.length !== need;
  return (
    <Dialog
      title={title}
      icon="hash"
      subtitle={t('track.scanSerial')}
      onClose={onClose}
      size="md"
      footer={
        <>
          {need !== null && <span className={`num me-auto text-[13px] font-semibold ${short ? 'text-amber-700' : 'text-emerald-700'}`}>{t('track.count', { got: list.length, need })}</span>}
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary" onClick={() => onOk(list)}>{t('common.ok')}</button>
        </>
      }
    >
      <div className="flex gap-2">
        <input
          ref={inputRef}
          className="input input-lg num flex-1"
          aria-label={t('track.serials')}
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (v.trim()) add(v);
              else onOk(list);
            }
          }}
        />
        <button className="btn btn-lg" disabled={!v.trim()} onClick={() => add(v)}><Icon name="plus" />{t('common.add')}</button>
      </div>
      {list.length > 0 && (
        <ol className="mt-3 max-h-56 space-y-1 overflow-auto">
          {list.map((s, i) => (
            <li key={s} className="flex items-center gap-2 rounded-lg border border-ink-150 px-3 py-1.5">
              <span className="num w-6 text-xs text-ink-400">{i + 1}</span>
              <span className="num flex-1 font-semibold" dir="ltr">{s}</span>
              {!inStock.includes(s) && inStock.length > 0 && <Badge tone="amber">{t('track.notHere')}</Badge>}
              <button className="btn btn-ghost btn-sm btn-icon hover:!text-red-600" aria-label={t('common.delete')} onClick={() => setList((l) => l.filter((x) => x !== s))}><Icon name="trash" /></button>
            </li>
          ))}
        </ol>
      )}
      {available.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 text-xs font-semibold text-ink-500">{t('track.pickFromStock')}</div>
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-auto">
            {available.slice(0, 200).map((s) => (
              <button key={s} className="num rounded-md border border-ink-200 bg-white px-2 py-1 text-xs hover:border-brand-300 hover:bg-brand-50" dir="ltr" onClick={() => add(s)}>{s}</button>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
