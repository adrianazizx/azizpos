import { getLang, t } from '@/lib/i18n';
import { rates, shopSettings } from '@/lib/queries';
import { dateTime, rate } from '@/lib/format';

export default async function Rates() {
  const lang = await getLang();
  const d = t(lang);
  const [list, s] = await Promise.all([rates(100), shopSettings()]);
  return (
    <section className="card">
      <h2 className="mb-2 font-bold">{d.history}</h2>
      <table className="tbl">
        <thead><tr><th>{d.date}</th><th className="text-end">{d.rates}</th><th>{d.setBy}</th><th>{d.note}</th></tr></thead>
        <tbody>{list.map((r, i) => <tr key={i}><td className="num">{dateTime(r.at, lang)}</td><td className="num text-end">{rate(r.rateE4, s.sypUnit)}</td><td>{r.by ?? ''}</td><td>{r.note ?? ''}</td></tr>)}</tbody>
      </table>
    </section>
  );
}
