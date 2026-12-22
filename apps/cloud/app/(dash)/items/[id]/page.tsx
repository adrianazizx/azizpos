import { notFound } from 'next/navigation';
import { convertUnit } from '@azizpos/core';
import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { can } from '@/lib/perms';
import { getPool } from '@/lib/db';
import { currentRate, itemDetail, shopSettings } from '@/lib/queries';
import { date, pct, qty, unitPrice, usd } from '@/lib/format';
import { Badge, Empty, PageTitle, Section, Stat } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/**
 * One item, as a price check or the stock list opens it (T79): the retail price in SYP and USD at
 * today's rate and the stock on top; stock per warehouse (in the scanned unit too), every price
 * level and unit in both currencies, and, with `costs`, last and average cost and the margins.
 */
export default async function Item({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ unit?: string }> }) {
  const user = await requirePerm('stock');
  const lang = await getLang();
  const d = t(lang);
  const { id } = await params;
  const { unit: scannedUnitId } = await searchParams;
  const db = getPool();
  const [s, r] = await Promise.all([shopSettings(db), currentRate(db, Date.now())]);
  const rateE4 = r?.rateE4 ?? null;
  const item = await itemDetail(db, decodeURIComponent(id), { costs: can(user, 'costs'), rateE4, priceRounding: s.priceRounding, retailLevelId: s.retailLevelId });
  if (!item) notFound();

  const name = (ar: string, en: string | null) => (lang === 'en' ? en ?? ar : ar);
  const base = item.units.find((u) => u.isBase) ?? item.units[0];
  const scanned = item.units.find((u) => u.id === scannedUnitId && !u.isBase);
  const inUnit = (e3: number, factorE3: number) => qty(Number((BigInt(e3) * 1000n) / BigInt(factorE3)));
  const low = item.minQtyE3 !== null && item.qtyE3 < item.minQtyE3;
  const $ = (minor: number) => usd(minor, s.sypUnit, lang);
  const price = (a: { currency: 'USD' | 'SYP'; e4: number } | null) => (a ? unitPrice(a.currency, a.e4, s.sypUnit, lang) : '—');
  /** A USD cost per base unit, and what it is in SYP at today's rate. */
  const cost = (e4: number | null) => (e4 === null ? '—' : unitPrice('USD', e4, s.sypUnit, lang));
  const costSyp = (e4: number | null) => (e4 === null || !rateE4 ? null : price(convertUnit({ currency: 'USD', e4 }, 'SYP', rateE4)));

  return (
    <>
      <AsOf />
      <PageTitle
        back={{ href: '/stock', label: d.back }}
        title={name(item.nameAr, item.nameEn)}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <span className="num">{item.code}</span>
            {item.categoryAr && <span>· {item.categoryAr}</span>}
            {!item.active && <Badge>{d.inactive}</Badge>}
          </span>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon="tag" tone="brand" label={`${d.retailPrice} (${base ? name(base.nameAr, base.nameEn) : ''})`} value={item.retail ? price(item.retail.syp) : '—'} sub={item.retail ? price(item.retail.usd) : d.noRetailPrice} />
        <Stat icon="box" tone={item.qtyE3 < 0 ? 'bad' : low ? 'default' : 'brand'} label={`${d.qty} (${base ? name(base.nameAr, base.nameEn) : ''})`} value={qty(item.qtyE3)} sub={low ? `${d.lowStock} · ${d.min} ${qty(item.minQtyE3 ?? 0)}` : item.minQtyE3 !== null ? `${d.min} ${qty(item.minQtyE3)}` : undefined} />
        {scanned && <Stat icon="scan" label={`${d.scannedUnit}: ${name(scanned.nameAr, scanned.nameEn)}`} value={inUnit(item.qtyE3, scanned.factorE3)} sub={`1 ${name(scanned.nameAr, scanned.nameEn)} = ${qty(scanned.factorE3)} ${base ? name(base.nameAr, base.nameEn) : ''}`} />}
        {item.costs && <Stat icon="coins" label={d.lastCost} value={cost(item.costs.lastE4)} sub={[costSyp(item.costs.lastE4), item.costs.lastDate ? date(item.costs.lastDate, lang) : d.perBaseUnit].filter(Boolean).join(' · ')} />}
        {item.costs && <Stat icon="wallet" label={d.avgCost} value={cost(item.costs.avgE4)} sub={[costSyp(item.costs.avgE4), `${d.stockValue} ${$(item.costs.valueUsd)}`].filter(Boolean).join(' · ')} />}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section flush icon="layers" title={d.stockByWarehouse}>
          <table className="tbl">
            <tbody>
              {item.stock.map((w) => (
                <tr key={w.warehouseId}>
                  <td>{name(w.nameAr, w.nameEn)}</td>
                  {scanned && <td className="num text-end text-ink-500">{inUnit(w.qtyE3, scanned.factorE3)} {name(scanned.nameAr, scanned.nameEn)}</td>}
                  <td className={`num text-end font-semibold ${w.qtyE3 < 0 ? 'text-red-700' : ''}`}>{qty(w.qtyE3)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{d.total}</td>
                {scanned && <td className="num text-end">{inUnit(item.qtyE3, scanned.factorE3)}</td>}
                <td className="num text-end">{qty(item.qtyE3)}</td>
              </tr>
            </tfoot>
          </table>
        </Section>

        <Section flush icon="tag" title={d.prices} sub={item.costs ? d.marginOnLast : undefined}>
          {item.prices.length === 0 ? (
            <Empty icon="tag" text={d.none} />
          ) : (
            <table className="tbl">
              <thead>
                <tr><th>{d.priceLevel}</th><th>{d.unit}</th><th className="num text-end">{d.inSyp}</th><th className="num text-end">{d.inUsd}</th>{item.costs && <th className="num text-end">{d.margin}</th>}</tr>
              </thead>
              <tbody>
                {item.prices.map((p) => {
                  const u = item.units.find((x) => x.id === p.unitId);
                  // The same margin as the till's item list: on the last cost (T90). It was on the average here, so the two disagreed.
                  const m = p.vsCost?.last ?? p.vsCost?.average ?? null;
                  return (
                    <tr key={`${p.levelId}|${p.unitId}|${p.currency}`} className={p.unitId === scanned?.id ? 'sel' : ''}>
                      <td>{name(p.levelAr, p.levelEn)}</td>
                      <td>{u ? name(u.nameAr, u.nameEn) : ''}</td>
                      {(['SYP', 'USD'] as const).map((c) => (
                        <td key={c} className={`num text-end ${p.currency === c ? 'font-semibold text-ink-900' : 'text-ink-600'}`}>{price(c === 'SYP' ? p.syp : p.usd)}</td>
                      ))}
                      {item.costs && (
                        <td className={`num text-end ${p.vsCost?.below ? 'text-red-700' : 'text-ink-600'}`}>
                          {m?.marginBps === null || m === null ? '—' : pct(m.marginBps)}
                          {p.vsCost?.below && <div className="text-[11px] font-semibold">{d.belowCost}</div>}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Section>

        <Section flush icon="hash" title={d.units}>
          {item.units.map((u) => (
            <div key={u.id} className={`flex items-center gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 sm:px-5 ${u.id === scanned?.id ? 'bg-brand-50' : ''}`}>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink-900">
                  {name(u.nameAr, u.nameEn)} {u.isBase && <Badge tone="brand">{d.baseUnit}</Badge>}
                </span>
                <span className="num block truncate text-xs text-ink-500">{u.barcodes.join(' · ') || '—'}</span>
              </span>
              {!u.isBase && <span className="num text-[13px] text-ink-600">= {qty(u.factorE3)} {base ? name(base.nameAr, base.nameEn) : ''}</span>}
            </div>
          ))}
        </Section>

        <Section flush icon="clock" title={d.recentMoves}>
          {item.movements.length === 0 ? (
            <Empty icon="inbox" text={d.none} />
          ) : (
            item.movements.map((m, i) => (
              <div key={i} className="flex items-center gap-3 border-b border-ink-100 px-4 py-2.5 last:border-b-0 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-ink-800">{d.docTypes[m.type] ?? m.type} <span className="num text-ink-500">{m.number ?? ''}</span></span>
                  <span className="block text-xs text-ink-500">{date(m.date, lang)}{m.warehouseAr ? ` · ${m.warehouseAr}` : ''}</span>
                </span>
                <b className={`num text-[14px] ${m.qtyE3 < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{m.qtyE3 > 0 ? '+' : ''}{qty(m.qtyE3)}</b>
              </div>
            ))
          )}
        </Section>
      </div>
    </>
  );
}
