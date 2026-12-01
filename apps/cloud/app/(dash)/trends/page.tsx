import { getLang, t } from '@/lib/i18n';
import { dailySales, shopSettings } from '@/lib/queries';
import { money } from '@/lib/format';

export default async function Trends() {
  const lang = await getLang();
  const d = t(lang);
  const [days, s] = await Promise.all([dailySales(30), shopSettings()]);
  const max = Math.max(1, ...days.map((x) => x.usd));
  return (
    <section className="card">
      <h2 className="mb-3 font-bold">{d.last30}</h2>
      <div className="space-y-1">
        {days.map((x) => (
          <div key={x.day} className="flex items-center gap-2 text-sm">
            <span className="num w-24 shrink-0 text-slate-500">{x.day}</span>
            <div className="h-4 rounded bg-emerald-500" style={{ width: `${Math.max(2, (x.usd / max) * 100)}%` }} />
            <span className="num shrink-0">{money({ currency: 'USD', minor: x.usd }, s.sypUnit, lang)}</span>
          </div>
        ))}
        {days.length === 0 && <p className="text-slate-500">{d.none}</p>}
      </div>
    </section>
  );
}
