import { notFound } from 'next/navigation';
import { countOf, getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { can } from '@/lib/perms';
import { getPool } from '@/lib/db';
import { dayDetail, isDay, shopSettings } from '@/lib/queries';
import { dayLabels, money, time, usd } from '@/lib/format';
import { Badge, Empty, PageTitle, RowLink, Section, Stat } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/** One day of sales: its totals, who sold, and every invoice (DECISIONS T90). */
export default async function SalesDay({ params }: { params: Promise<{ day: string }> }) {
  const user = await requirePerm('sales');
  const lang = await getLang();
  const d = t(lang);
  const { day } = await params;
  if (!isDay(day)) notFound();
  const db = getPool();
  const [x, s] = await Promise.all([dayDetail(db, day, { costs: can(user, 'costs') }), shopSettings(db)]);
  const $ = (minor: number) => usd(minor, s.sypUnit, lang);
  return (
    <>
      <AsOf />
      <PageTitle back={{ href: '/sales', label: d.back }} title={dayLabels(day, lang).long} sub={d.inUsd} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon="cart" tone="brand" label={d.sales} value={$(x.salesUsd)} />
        <Stat icon="receipt" label={d.invoices} value={x.invoices} sub={x.returns ? `${d.returns}: ${x.returns}` : undefined} />
        <Stat icon="users" label={d.creditGiven} value={$(x.creditUsd)} />
        {x.profitUsd !== null && <Stat icon="trend" tone={x.profitUsd < 0 ? 'bad' : 'good'} label={d.profit} value={$(x.profitUsd)} />}
      </div>
      {x.cashiers.length > 1 && (
        <Section flush className="mb-4" icon="users" title={d.byCashier}>
          {x.cashiers.map((c) => (
            <div key={c.name} className="flex items-center gap-3 border-b border-ink-100 px-4 py-2.5 last:border-b-0 sm:px-5">
              <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink-900">{c.name}</span>
              <span className="text-xs text-ink-500">{countOf(c.invoices, 'invoice', lang)}</span>
              <b className="num text-[14px]">{$(c.salesUsd)}</b>
            </div>
          ))}
        </Section>
      )}
      <Section flush icon="receipt" title={d.invoices}>
        {x.rows.length === 0 ? (
          <Empty icon="receipt" text={d.noInvoices} />
        ) : (
          x.rows.map((r) => (
            <RowLink
              key={r.id}
              href={`/invoices/${r.id}`}
              title={<span className="flex items-center gap-2"><span className="truncate">{r.customer ?? d.walkIn}</span>{r.type === 'sales_return' && <Badge tone="amber">{d.docTypes.sales_return}</Badge>}</span>}
              sub={<><span className="num">{time(r.at, lang)}</span> · <span className="num">{r.number}</span>{r.cashier ? ` · ${r.cashier}` : ''}</>}
              end={money({ currency: r.currency, minor: r.type === 'sales_return' ? -r.total : r.total }, s.sypUnit, lang)}
              endSub={r.debtUsd > 0 ? <span className="text-amber-700">{d.creditGiven} <span className="num">{$(r.debtUsd)}</span></span> : undefined}
            />
          ))
        )}
        {x.rows.length < x.invoices + x.returns && <p className="border-t border-ink-100 px-4 py-2 text-xs text-ink-500 sm:px-5">{d.newestOnly}</p>}
      </Section>
    </>
  );
}
