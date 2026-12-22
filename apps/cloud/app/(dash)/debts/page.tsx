import { normalizeArabic, normalizeDigits, searchTokens } from '@azizpos/core';
import { Icon } from '@azizpos/ui/icons';
import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { debts, shopSettings, type DebtRow } from '@/lib/queries';
import { money } from '@/lib/format';
import { Empty, PageTitle, RowLink, Section } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/** What customers owe and what the shop owes suppliers, per currency, with the part older than 60 days. */
export default async function Debts({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requirePerm('debts');
  const q = ((await searchParams).q ?? '').slice(0, 64).trim();
  const lang = await getLang();
  const d = t(lang);
  const db = getPool();
  const [all, s] = await Promise.all([debts(db, Date.now()), shopSettings(db)]);
  const tokens = searchTokens(q);
  const digits = normalizeDigits(q).replace(/\D/g, '');
  const rows = q ? all.filter((r) => tokens.every((x) => normalizeArabic(r.name).includes(x)) || (digits.length >= 3 && normalizeDigits(r.phone ?? '').replace(/\D/g, '').includes(digits))) : all;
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
          <Empty icon={q ? 'search' : 'checkCircle'} text={q ? d.noMatch : d.noDebts} />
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
      <AsOf />
      <PageTitle title={d.debts} />
      <form className="mb-3" action="/debts">
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" />
          <input name="q" defaultValue={q} placeholder={d.searchParties} aria-label={d.searchParties} className="input input-lg ps-9" inputMode="search" autoComplete="off" />
        </div>
      </form>
      <div className="grid gap-4 lg:grid-cols-2">
        {block('receivable', d.customers)}
        {block('payable', d.suppliers)}
      </div>
    </>
  );
}
