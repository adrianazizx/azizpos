import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { unitPrice } from '../lib/format';
import { Dialog, Empty, useAction } from './ui';
import { Icon } from './icons';
import { ItemSearch, type ItemHit } from './pickers';

/** The shop's quick-item buttons: items without a barcode, one tap on the sale screen (DECISIONS T89). */
export function useQuickItems() {
  const [items, setItems] = useState<ItemHit[]>([]);
  const load = useCallback(() => void call<ItemHit[]>('quickItems.list').then(setItems).catch(() => undefined), []);
  useEffect(load, [load]);
  return { items, load };
}

export function QuickItemsBar({ items, onPick, onEdit }: { items: readonly ItemHit[]; onPick: (itemId: string) => void; onEdit: () => void }) {
  const { t } = useTranslation();
  const { fmt, can } = useApp();
  if (items.length === 0) return null;
  return (
    <div className="flex max-h-[104px] flex-wrap items-stretch gap-2 overflow-y-auto" data-testid="quick-items" aria-label={t('quick.title')}>
      {items.map((i) => (
        <button key={i.id} type="button" className="card flex h-12 max-w-52 items-center gap-2 px-3 text-start transition hover:border-brand-300 hover:bg-brand-50" onClick={() => onPick(i.id)}>
          <span className="min-w-0">
            <span className="block truncate text-[13.5px] font-semibold leading-tight text-ink-900">{fmt.lang === 'en' && i.nameEn ? i.nameEn : i.nameAr}</span>
            {i.basePrice && <span className="num block text-start text-xs text-ink-500">{unitPrice(i.basePrice.currency, i.basePrice.priceE4, fmt)}</span>}
          </span>
        </button>
      ))}
      {can('catalog.edit') && <button type="button" className="btn btn-ghost btn-icon h-12" title={t('quick.edit')} aria-label={t('quick.edit')} onClick={onEdit}><Icon name="sliders" /></button>}
    </div>
  );
}

/** Choose which items get a button, and their order. */
export function QuickItemsDialog({ items: start, onClose, onSaved }: { items: readonly ItemHit[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const [items, setItems] = useState<{ id: string; code: string; nameAr: string }[]>(start.map((i) => ({ id: i.id, code: i.code, nameAr: i.nameAr })));
  const add = (hit: { itemId: string }) =>
    act(async () => {
      if (items.some((i) => i.id === hit.itemId)) return;
      const d = await call<{ item: { id: string; code: string; nameAr: string } }>('catalog.get', { id: hit.itemId });
      setItems((l) => [...l, { id: d.item.id, code: d.item.code, nameAr: d.item.nameAr }]);
    });
  const move = (i: number, by: number) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    if (x) next.splice(i + by, 0, x);
    setItems(next);
  };
  const save = () =>
    act(async () => {
      await call('quickItems.save', { itemIds: items.map((i) => i.id) });
      onSaved();
      onClose();
    }, t('common.saved'));
  return (
    <Dialog
      title={t('quick.title')}
      subtitle={t('quick.hint')}
      icon="grid"
      size="md"
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => void save()}><Icon name="check" />{t('common.save')}</button></>}
    >
      <ItemSearch autoFocus placeholder={t('sale.scan')} onPick={(h) => void add(h)} />
      <div className="mt-3 space-y-1.5">
        {items.length === 0 && <Empty icon="grid" text={t('quick.empty')} />}
        {items.map((i, n) => (
          <div key={i.id} className="flex items-center gap-2 rounded-lg border border-ink-150 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{i.nameAr} <span className="num text-xs font-normal text-ink-500">{i.code}</span></span>
            <button className="btn btn-ghost btn-sm btn-icon" disabled={n === 0} aria-label={t('quick.up')} onClick={() => move(n, -1)}><Icon name="chevronDown" className="rotate-180" /></button>
            <button className="btn btn-ghost btn-sm btn-icon" disabled={n === items.length - 1} aria-label={t('quick.down')} onClick={() => move(n, 1)}><Icon name="chevronDown" /></button>
            <button className="btn btn-ghost btn-sm btn-icon hover:!text-red-600" aria-label={t('common.delete')} onClick={() => setItems(items.filter((x) => x.id !== i.id))}><Icon name="trash" /></button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
