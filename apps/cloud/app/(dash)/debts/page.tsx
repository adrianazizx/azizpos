import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { debts, shopSettings, type DebtRow } from '@/lib/queries';
import { money } from '@/lib/format';
import { Empty, PageTitle, RowLink, Section } from '@/components/ui';

/** What customers owe and what the shop owes suppliers, per currency, with the part older than 60 days. */
export default async function Debts() {
  await requirePerm('debts');
  const lang = await getLang();
  const d = t(lang);
  const db = getPool();
  const [rows, s] = await Promise.all([debts(db, Date.now()), shopSettings(db)]);
  const fmt = (r: Pick<DebtRow, 'currency'>, minor: number) => money({ currency: r.currency, minor }, s.sypUnit, lang);
  const totals = (list: DebtRow[]) =>
    (['USD', 'SYP'] as const)
      .map((c) => ({ c, v: list.filter((r) => r.currency === c).reduce((a, r) => a + r.balance, 0) }))
      .filter((x) => x.v !== 0)
      .map((x) => money({ currency: x.c, minor: x.v }, s.sypUnit, lang))
      .join(' · ');
  const block = (role: 'receivable' | 'payable', title: string) => {
    const list = rows.filter((r) => r.role === role);
    return (
      <Section flush icon={role === 'receivable' ? 'users' : 'truck'} title={title} sub={totals(list) || undefined}>
        {list.length === 0 ? (
          <Empty icon="checkCircle" text={d.noDebts} />
        ) : (
          list.map((r) => (
            <RowLink
              key={`${r.partyId}|${r.currency}`}
              href={`/parties/${r.partyId}`}
              title={r.name}
              sub={r.phone ? <span className="num">{r.phone}</span> : undefined}
              end={fmt(r, r.balance)}
              endSub={r.overdue > 0 ? <span className="font-semibold text-amber-700">{d.overdue} {fmt(r, r.overdue)}</span> : undefined}
            />
          ))
        )}
      </Section>
    );
  };
  return (
    <>
      <PageTitle title={d.debts} />
      <div className="grid gap-4 lg:grid-cols-2">
        {block('receivable', d.customers)}
        {block('payable', d.suppliers)}
      </div>
    </>
  );
}
