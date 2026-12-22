import Link from 'next/link';
import { Icon } from '@azizpos/ui/icons';
import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { can } from '@/lib/perms';
import { getPool } from '@/lib/db';
import { shopSettings, stockList, type StockFilter } from '@/lib/queries';
import { qty, usd } from '@/lib/format';
import { Badge, Empty, PageTitle } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/** Items and their stock: search (barcode, code, name) and the low / negative filters. */
export default async function Stock({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string }> }) {
  const user = await requirePerm('stock');
  const lang = await getLang();
  const d = t(lang);
  const sp = await searchParams;
  const q = (sp.q ?? '').slice(0, 64);
  const filter: StockFilter = sp.filter === 'low' || sp.filter === 'negative' ? sp.filter : 'all';
  const costs = can(user, 'costs');
  const db = getPool();
  const [{ rows, valueUsd }, s] = await Promise.all([stockList(db, { q, filter, costs }), shopSettings(db)]);
  const tabs: [StockFilter, string][] = [['all', d.all], ['low', d.lowStock], ['negative', d.negativeStock]];
  const href = (f: StockFilter) => `/stock?${new URLSearchParams({ ...(q ? { q } : {}), ...(f !== 'all' ? { filter: f } : {}) }).toString()}`;
  return (
    <>
      <AsOf />
      <PageTitle title={d.stock} sub={valueUsd !== null ? `${d.stockValue}: ${usd(valueUsd, s.sypUnit, lang)}` : undefined} actions={<Link href="/scan" className="btn btn-primary"><Icon name="scan" />{d.scan}</Link>} />
      <form className="mb-3 flex gap-2" action="/stock">
        {filter !== 'all' && <input type="hidden" name="filter" value={filter} />}
        <div className="relative flex-1">
          <Icon name="search" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" />
          <input name="q" defaultValue={q} placeholder={d.searchStock} className="input input-lg ps-9" inputMode="search" autoComplete="off" />
        </div>
      </form>
      <div className="mb-3 flex gap-1.5 overflow-x-auto">
        {tabs.map(([f, label]) => (
          <Link key={f} href={href(f)} className={`badge h-8 px-3 ${f === filter ? 'bg-brand-600 text-white' : 'bg-white text-ink-600 ring-1 ring-ink-150'}`}>{label}</Link>
        ))}
      </div>
      <section className="card-flush">
        {rows.length === 0 ? (
          <Empty icon="box" text={d.noItems} />
        ) : (
          rows.map((r) => {
            const low = r.minQtyE3 !== null && r.qtyE3 < r.minQtyE3;
            const unit = lang === 'en' ? r.baseUnitEn ?? r.baseUnitAr : r.baseUnitAr;
            return (
              <Link key={r.id} href={`/items/${r.id}`} className="flex items-center gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 hover:bg-ink-25 active:bg-ink-50 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-ink-900">{lang === 'en' ? r.nameEn ?? r.nameAr : r.nameAr}</span>
                  <span className="flex items-center gap-2 text-xs text-ink-500">
                    <span className="num">{r.code}</span>
                    {!r.active && <Badge>{d.inactive}</Badge>}
                  </span>
                </span>
                <span className="text-end">
                  <b className={`num block text-[15px] ${r.qtyE3 < 0 ? 'text-red-700' : low ? 'text-amber-700' : 'text-ink-900'}`}>{qty(r.qtyE3)}</b>
                  <span className="block text-xs text-ink-500">
                    {unit ?? ''}
                    {r.valueUsd !== null && r.valueUsd !== 0 ? <> · <span className="num">{usd(r.valueUsd, s.sypUnit, lang)}</span></> : null}
                  </span>
                </span>
              </Link>
            );
          })
        )}
      </section>
      {rows.length >= 200 && <p className="mt-2 text-xs text-ink-500">{d.shownFirst}</p>}
    </>
  );
}
