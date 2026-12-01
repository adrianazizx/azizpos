import { getLang, t } from '@/lib/i18n';
import { conflicts } from '@/lib/queries';
import { dateTime } from '@/lib/format';

export default async function Conflicts() {
  const lang = await getLang();
  const d = t(lang);
  const list = await conflicts();
  return (
    <section className="card">
      {list.length === 0 && <p className="text-slate-500">{d.none}</p>}
      <table className="tbl">
        <thead><tr><th>{d.date}</th><th>{d.kind}</th><th>{d.entity}</th><th>{d.details}</th><th>{d.status}</th></tr></thead>
        <tbody>
          {list.map((c, i) => (
            <tr key={i}>
              <td className="num">{dateTime(c.at, lang)}</td><td>{c.kind}</td><td>{c.entity}</td>
              <td className="max-w-48 truncate text-xs">{JSON.stringify(c.details)}</td><td>{c.resolved ? d.resolved : d.open}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
