import { countOf, getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { salesByDay, shopSettings } from '@/lib/queries';
import { dayLabels, usd } from '@/lib/format';
import { Empty, PageTitle, RowLink, Section } from '@/components/ui';
import { AsOf } from '@/components/as-of';
import { BarChart } from '@/components/bar-chart';

/** The last 30 days of sales (net of returns, in USD), newest first; a day opens its invoices (DECISIONS T90). */
export default async function Sales() {
  await requirePerm('sales');
  const lang = await getLang();
  const d = t(lang);
  const db = getPool();
  const [days, s] = await Promise.all([salesByDay(db, Date.now(), 30), shopSettings(db)]);
  const $ = (minor: number) => usd(minor, s.sypUnit, lang);
  const total = days.reduce((a, x) => a + x.salesUsd, 0);
  const active = [...days].reverse().filter((x) => x.invoices > 0 || x.returns > 0);
  return (
    <>
      <AsOf />
      <PageTitle title={d.sales} sub={`${d.last30} · ${d.inUsd}`} />
      <Section className="mb-4" icon="chart" title={$(total)} sub={d.last30}>
        <BarChart label={d.last30} height={130} bars={days.map((x) => { const l = dayLabels(x.day, lang); return { key: x.day, label: l.short, title: l.long, value: x.salesUsd, text: $(x.salesUsd) }; })} />
      </Section>
      <Section flush icon="calendar" title={d.invoices} sub={d.tapDay}>
        {active.length === 0 ? (
          <Empty icon="receipt" text={d.none} />
        ) : (
          active.map((x) => (
            <RowLink
              key={x.day}
              href={`/sales/${x.day}`}
              title={dayLabels(x.day, lang).long}
              sub={[countOf(x.invoices, 'invoice', lang), x.returns ? `${d.returns}: ${x.returns}` : null, x.creditUsd ? `${d.creditGiven}: ${$(x.creditUsd)}` : null].filter(Boolean).join(' · ')}
              end={$(x.salesUsd)}
            />
          ))
        )}
      </Section>
    </>
  );
}
