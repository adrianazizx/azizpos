import { getLang, t } from '@/lib/i18n';
import { partyBalances, shopSettings } from '@/lib/queries';
import { money } from '@/lib/format';

export default async function Balances() {
  const lang = await getLang();
  const d = t(lang);
  const [rows, s] = await Promise.all([partyBalances(), shopSettings()]);
  const section = (title: string, role: 'receivable' | 'payable') => {
    const list = rows.filter((r) => r.role === role);
    const totals = (['USD', 'SYP'] as const).map((c) => ({ c, v: list.filter((r) => r.currency === c).reduce((a, r) => a + r.amount, 0) }));
    return (
      <section className="card">
        <h2 className="mb-2 font-bold">{title}</h2>
        <div className="mb-2 flex gap-4 text-sm">{totals.map((x) => <span key={x.c} className="num font-semibold">{money({ currency: x.c, minor: role === 'payable' ? -x.v : x.v }, s.sypUnit, lang)}</span>)}</div>
        <table className="tbl">
          <thead><tr><th>{d.party}</th><th className="text-end">{d.balance}</th></tr></thead>
          <tbody>{list.map((r, i) => <tr key={i}><td>{r.name}</td><td className="num text-end">{money({ currency: r.currency, minor: role === 'payable' ? -r.amount : r.amount }, s.sypUnit, lang)}</td></tr>)}</tbody>
        </table>
      </section>
    );
  };
  return (
    <>
      {section(d.receivables, 'receivable')}
      {section(d.payables, 'payable')}
    </>
  );
}
