import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Callout, Empty } from './ui';
import { Icon } from './icons';
import { ItemSearch, itemDetail, type ItemDetail } from './pickers';

export interface ItemLine {
  itemId: string;
  code: string;
  name: string;
  units: ItemDetail['units'];
  unitId: string;
  qty: string;
  value: string;
}

/** The item-line editor used by purchases and stock documents: a search box over a table of lines. */
export function ItemLines({ lines, onChange, valueLabel, showUnit = true, showValue = true, emptyText, hint }: { lines: ItemLine[]; onChange: (l: ItemLine[]) => void; valueLabel: string; showUnit?: boolean; showValue?: boolean; emptyText?: string; /** Shown under a line's value input (e.g. the last purchase cost). */ hint?: (line: ItemLine, index: number) => ReactNode }) {
  const { t } = useTranslation();
  const [err, setErr] = useState<string | null>(null);
  const add = async (hit: { itemId: string; unitId?: string }) => {
    try {
      const d = await itemDetail(hit.itemId);
      const unitId = hit.unitId ?? d.units.find((u) => u.isBase)?.id ?? '';
      onChange([...lines, { itemId: d.item.id, code: d.item.code, name: d.item.nameAr, units: d.units, unitId, qty: '1', value: '' }]);
    } catch (e) {
      setErr(String(e));
    }
  };
  const set = (i: number, patch: Partial<ItemLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div>
      <div className="border-b border-ink-100 p-3">
        <ItemSearch placeholder={t('sale.scan')} onPick={(h) => void add(h)} />
        {err && <div className="mt-2"><Callout tone="red">{err}</Callout></div>}
      </div>
      {lines.length === 0 ? (
        <Empty icon="scan" text={emptyText ?? t('stock.emptyLines')} />
      ) : (
        <table className="tbl">
          <thead><tr><th className="w-10 text-center">#</th><th>{t('sale.item')}</th>{showUnit && <th className="w-36">{t('common.unit')}</th>}<th className="w-28">{t('common.qty')}</th>{showValue && <th className="w-36">{valueLabel}</th>}<th className="w-12" /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="group">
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
                <td><input className="input input-sm num text-center" aria-label={t('common.qty')} value={l.qty} onFocus={(e) => e.target.select()} onChange={(e) => set(i, { qty: e.target.value })} /></td>
                {showValue && <td><input className="input input-sm num text-center" aria-label={valueLabel} value={l.value} onChange={(e) => set(i, { value: e.target.value })} />{hint?.(l, i)}</td>}
                <td><button className="btn btn-ghost btn-sm btn-icon opacity-60 group-hover:opacity-100 hover:!text-red-600" aria-label={t('common.delete')} onClick={() => onChange(lines.filter((_, j) => j !== i))}><Icon name="trash" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
