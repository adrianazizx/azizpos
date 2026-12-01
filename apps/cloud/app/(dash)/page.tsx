import { getLang, t, ago } from '@/lib/i18n';
import { rates, shopSettings, todaySales } from '@/lib/queries';
import { money, rate } from '@/lib/format';

export default async function Today() {
  const lang = await getLang();
  const d = t(lang);
  const [rows, s, r] = await Promise.all([todaySales(), shopSettings(), rates(1)]);
  const sum = (f: (x: (typeof rows)[number]) => number, type: string) => rows.filter((x) => x.type === type).reduce((a, x) => a + f(x), 0);
  const netUsd = sum((x) => x.usd, 'sales_invoice') - sum((x) => x.usd, 'sales_return');
  return (
    <>
      <section className="card">
        <div className="text-sm text-slate-500">{d.salesToday} — {d.inUsd}</div>
        <div className="num text-3xl font-bold">{money({ currency: 'USD', minor: netUsd }, s.sypUnit, lang)}</div>
        <div className="mt-2 flex gap-4 text-sm text-slate-600">
          <span>{d.invoices}: <b className="num">{sum((x) => x.n, 'sales_invoice')}</b></span>
          <span>{d.returns}: <b className="num">{sum((x) => x.n, 'sales_return')}</b></span>
          <span>{d.creditSales}: <b className="num">{money({ currency: 'USD', minor: sum((x) => x.debt, 'sales_invoice') }, s.sypUnit, lang)}</b></span>
        </div>
      </section>
      <section className="card">
        <div className="mb-2 text-sm text-slate-500">{d.byCurrency}</div>
        <table className="tbl">
          <tbody>
            {(['USD', 'SYP'] as const).map((c) => (
              <tr key={c}>
                <td>{c}</td>
                <td className="num text-end">{money({ currency: c, minor: rows.filter((x) => x.currency === c && x.type === 'sales_invoice').reduce((a, x) => a + x.total, 0) - rows.filter((x) => x.currency === c && x.type === 'sales_return').reduce((a, x) => a + x.total, 0) }, s.sypUnit, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {r[0] && (
        <section className="card">
          <div className="text-sm text-slate-500">{d.currentRate}</div>
          <div className="num text-2xl font-bold">{rate(r[0].rateE4, s.sypUnit)}</div>
          <div className="text-xs text-slate-500">{d.setAgo} {ago(r[0].at, d)}</div>
        </section>
      )}
    </>
  );
}
