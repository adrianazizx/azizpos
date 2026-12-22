import { getLang, t, ago } from '@/lib/i18n';
import { requireUser } from '@/lib/session';
import { getPool } from '@/lib/db';
import { rates, shopSettings } from '@/lib/queries';
import { dateTime, rate } from '@/lib/format';
import { Empty, PageTitle, Section, Stat } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/** The exchange rate the tills use, and its history (rates are set on a till). */
export default async function Rates() {
  await requireUser();
  const lang = await getLang();
  const d = t(lang);
  const db = getPool();
  const [list, s] = await Promise.all([rates(db, 100), shopSettings(db)]);
  const current = list[0];
  return (
    <>
      <AsOf />
      <PageTitle title={d.rates} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon="exchange" tone="brand" label={d.currentRate} value={current ? rate(current.rateE4, s.sypUnit) : d.noRate} sub={current ? `${ago(current.at, d, Date.now(), lang)}${current.by ? ` · ${current.by}` : ''}` : undefined} />
      </div>
      <Section flush icon="clock" title={d.history}>
        {list.length === 0 ? (
          <Empty icon="exchange" text={d.noRate} />
        ) : (
          <table className="tbl">
            <thead><tr><th>{d.date}</th><th className="num text-end">{d.rate}</th><th>{d.setBy}</th><th className="hidden sm:table-cell">{d.note}</th></tr></thead>
            <tbody>
              {list.map((r, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap text-ink-600">{dateTime(r.at, lang)}</td>
                  <td className="num text-end font-semibold">{rate(r.rateE4, s.sypUnit)}</td>
                  <td>{r.by ?? ''}</td>
                  <td className="hidden text-ink-500 sm:table-cell">{r.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}
