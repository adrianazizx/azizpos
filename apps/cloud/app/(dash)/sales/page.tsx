import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { salesByDay, shopSettings } from '@/lib/queries';
import { dayLabels, usd } from '@/lib/format';
import { PageTitle, Section } from '@/components/ui';
import { BarChart } from '@/components/bar-chart';

/** The last 30 days of sales (net of returns, in USD), newest first in the list. */
export default async function Sales() {
  await requirePerm('sales');
  const lang = await getLang();
  const d = t(lang);
  const db = getPool();
  const [days, s] = await Promise.all([salesByDay(db, Date.now(), 30), shopSettings(db)]);
  const $ = (minor: number) => usd(minor, s.sypUnit, lang);
  const total = days.reduce((a, x) => a + x.salesUsd, 0);
  return (
    <>
      <PageTitle title={d.sales} sub={`${d.last30} · ${d.inUsd}`} />
      <Section className="mb-4" icon="chart" title={$(total)} sub={d.last30}>
        <BarChart label={d.last30} height={130} bars={days.map((x) => { const l = dayLabels(x.day, lang); return { key: x.day, label: l.short, title: l.long, value: x.salesUsd, text: $(x.salesUsd) }; })} />
      </Section>
      <section className="card-flush">
        <table className="tbl">
          <thead>
            <tr><th>{d.date}</th><th className="num text-end">{d.invoices}</th><th className="num text-end">{d.creditGiven}</th><th className="num text-end">{d.sales}</th></tr>
          </thead>
          <tbody>
            {[...days].reverse().map((x) => (
              <tr key={x.day}>
                <td>{dayLabels(x.day, lang).long}</td>
                <td className="num text-end">{x.invoices}{x.returns ? <span className="text-ink-400"> / −{x.returns}</span> : null}</td>
                <td className="num text-end text-ink-500">{x.creditUsd ? $(x.creditUsd) : ''}</td>
                <td className="num text-end font-semibold">{$(x.salesUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
