import { getLang, t } from '@/lib/i18n';
import { shopSettings, stockSummary } from '@/lib/queries';
import { money, qty } from '@/lib/format';

export default async function Stock() {
  const lang = await getLang();
  const d = t(lang);
  const [st, s] = await Promise.all([stockSummary(), shopSettings()]);
  const list = (title: string, rows: typeof st.low) => (
    <section className="card">
      <h2 className="mb-2 font-bold">{title} ({rows.length})</h2>
      <table className="tbl">
        <thead><tr><th>{d.item}</th><th className="text-end">{d.qty}</th><th className="text-end">{d.min}</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code}><td>{r.code} — {r.name}</td><td className="num text-end">{qty(r.qty)}</td><td className="num text-end">{r.min === null ? '' : qty(r.min)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
  return (
    <>
      <section className="card">
        <div className="text-sm text-slate-500">{d.stockValue}</div>
        <div className="num text-2xl font-bold">{money({ currency: 'USD', minor: st.value }, s.sypUnit, lang)}</div>
      </section>
      {list(d.lowStock, st.low)}
      {list(d.negativeStock, st.negative)}
    </>
  );
}
