import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { Badge, Callout } from './ui';
import { Icon } from './icons';

export interface BarcodeOwner {
  barcode: string;
  itemId: string;
  unitId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  active: boolean;
  unitNameAr: string;
}

/** The barcodes typed into one unit of the item window ("a, b c"), split the way saving splits them. */
export const splitBarcodes = (text: string) => text.split(/[,\s]+/).map((b) => b.trim()).filter(Boolean);

/**
 * Barcodes typed into the item window that another item already has (inactive items included),
 * looked up a moment after typing stops, and barcodes typed twice in the window itself (T69).
 * Saving refuses both too; this says so, and names the item, before Save is pressed.
 */
export function useBarcodeCheck(texts: readonly string[], exceptItemId: string | null) {
  const all = texts.flatMap(splitBarcodes);
  const typed = new Set(all);
  const key = [...typed].filter((b) => b.length <= 64).sort().join(' ');
  const [found, setFound] = useState<BarcodeOwner[]>([]);
  useEffect(() => {
    if (!key) return setFound([]);
    let live = true;
    const h = setTimeout(() => void call<BarcodeOwner[]>('catalog.barcodeOwners', { barcodes: key.split(' ').slice(0, 50), exceptItemId }).then((r) => live && setFound(r)).catch(() => undefined), 150);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [key, exceptItemId]);
  // Only barcodes still typed count: one removed since the last answer is no longer a problem.
  const owners = found.filter((o) => typed.has(o.barcode));
  const repeated = [...new Set(all.filter((b, i) => all.indexOf(b) !== i))];
  return { owners, repeated, clash: owners.length > 0 || repeated.length > 0 };
}

/** "Barcode … already belongs to": the item that has it, with an optional button to use (or open) it. */
export function BarcodeTaken({ owners, repeated, action }: { owners: BarcodeOwner[]; repeated: string[]; action?: { label: string; onUse: (itemId: string, unitId: string) => void } }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  if (owners.length === 0 && repeated.length === 0) return null;
  return (
    <div data-testid="barcode-taken" className="mt-3 space-y-2">
      {owners.map((o) => (
        <div key={`${o.barcode}-${o.itemId}`} className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-900"><Icon name="scan" className="size-3.5" />{t('catalog.barcodeTakenBy', { barcode: o.barcode })}</div>
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-white text-ink-500"><Icon name="box" /></span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2">
                <bdi className="truncate text-[14.5px] font-bold text-ink-900">{fmt.lang === 'en' && o.nameEn ? o.nameEn : o.nameAr}</bdi>
                {!o.active && <Badge>{t('common.inactive')}</Badge>}
              </span>
              <span className="block text-xs text-ink-600"><span className="num">{o.code}</span> · {t('common.unit')}: {o.unitNameAr}</span>
            </span>
            {action && <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={() => action.onUse(o.itemId, o.unitId)}><Icon name="check" />{action.label}</button>}
          </div>
        </div>
      ))}
      {repeated.map((b) => <Callout key={b}>{t('catalog.barcodeRepeated', { barcode: b })}</Callout>)}
    </div>
  );
}
