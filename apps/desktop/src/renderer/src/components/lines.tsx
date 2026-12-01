import { useState } from 'react';
import { useTranslation } from 'react-i18next';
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

/** A simple item-line editor used by purchases and stock documents. */
export function ItemLines({ lines, onChange, valueLabel, showUnit = true, showValue = true }: { lines: ItemLine[]; onChange: (l: ItemLine[]) => void; valueLabel: string; showUnit?: boolean; showValue?: boolean }) {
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
    <div className="space-y-2">
      <ItemSearch placeholder={t('sale.scan')} onPick={(h) => void add(h)} />
      {err && <p className="text-sm text-red-600">{err}</p>}
      <table className="tbl">
        <thead><tr><th>{t('sale.item')}</th>{showUnit && <th>{t('common.unit')}</th>}<th className="w-28">{t('common.qty')}</th>{showValue && <th className="w-36">{valueLabel}</th>}<th /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>{l.code} — {l.name}</td>
              {showUnit && (
                <td>
                  <select className="input py-0.5" value={l.unitId} onChange={(e) => set(i, { unitId: e.target.value })}>
                    {l.units.map((u) => <option key={u.id} value={u.id}>{u.nameAr}</option>)}
                  </select>
                </td>
              )}
              <td><input className="input num py-0.5" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} /></td>
              {showValue && <td><input className="input num py-0.5" value={l.value} onChange={(e) => set(i, { value: e.target.value })} /></td>}
              <td><button className="text-slate-400 hover:text-red-600" onClick={() => onChange(lines.filter((_, j) => j !== i))}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
