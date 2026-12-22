import Link from 'next/link';
import { Icon } from '@azizpos/ui/icons';
import { countOf, getLang, t, ago } from '@/lib/i18n';
import { requireUser } from '@/lib/session';
import { can } from '@/lib/perms';
import { getPool } from '@/lib/db';
import { cashOverview, currentRate, shopSettings, today } from '@/lib/queries';
import { dayLabels, money, pct, qty, rate, usd } from '@/lib/format';
import { Empty, PageTitle, Section, Stat } from '@/components/ui';
import { BarChart } from '@/components/bar-chart';
import { AsOf } from '@/components/as-of';

/** "Today", the till's Home screen on the phone: each part only for the areas this user may see. */
export default async function Today() {
  const user = await requireUser();
  const lang = await getLang();
  const d = t(lang);
  const db = getPool();
  const now = Date.now();
  const may = { sales: can(user, 'sales'), costs: can(user, 'costs'), stock: can(user, 'stock'), debts: can(user, 'debts') };
  const [td, s, current] = await Promise.all([today(db, now, may), shopSettings(db), currentRate(db, now)]);
  // The owner's drawers: what each holds now, and the last close that did not match.
  const cash = can(user, 'admin') ? await cashOverview(db, 5) : null;
  const lastOff = cash?.shifts.find((x) => x.closedAt !== null && now - x.closedAt < 2 * 86_400_000 && x.counts.some((k) => k.variance !== 0)) ?? null;
  const $ = (minor: number) => usd(minor, s.sypUnit, lang);

  const tiles = [
    td.sales && <Stat key="sales" icon="cart" tone="brand" label={d.salesToday} value={$(td.sales.salesUsd)} sub={`${d.invoices}: ${td.sales.invoices} · ${d.returns}: ${td.sales.returns}`} />,
    td.sales && <Stat key="avg" icon="receipt" label={d.average} value={td.sales.averageUsd === null ? '—' : $(td.sales.averageUsd)} />,
    td.profit && <Stat key="profit" icon="trend" tone={td.profit.profitUsd < 0 ? 'bad' : 'good'} label={d.profit} value={$(td.profit.profitUsd)} sub={td.profit.marginBps === null ? undefined : `${d.margin} ${pct(td.profit.marginBps)}`} />,
    td.sales && <Stat key="credit" icon="users" label={d.creditGiven} value={$(td.sales.creditUsd)} />,
    td.debts && (
      <Stat
        key="owed"
        icon="wallet"
        label={d.customersOwe}
        value={$(td.debts.receivables.USD)}
        sub={[td.debts.receivables.SYP ? money({ currency: 'SYP', minor: td.debts.receivables.SYP }, s.sypUnit, lang) : null, td.debts.customersOwing > 0 ? countOf(td.debts.customersOwing, 'customer', lang) : null].filter(Boolean).join(' · ')}
      />
    ),
  ].filter(Boolean);

  const attention = [
    lastOff && {
      href: '/cash',
      icon: 'banknote' as const,
      tone: 'text-red-700 bg-red-50',
      label: `${d.countDiffers}: ${lastOff.till}${lastOff.closedBy ? ` · ${lastOff.closedBy}` : ''}`,
      value: lastOff.counts.filter((k) => k.variance !== 0).map((k) => money({ currency: k.currency, minor: k.variance }, s.sypUnit, lang)).join(' · '),
    },
    td.stock && td.stock.low > 0 && { href: '/stock?filter=low', icon: 'package' as const, tone: 'text-amber-700 bg-amber-50', label: d.lowStock, value: String(td.stock.low) },
    td.stock && td.stock.negative > 0 && { href: '/stock?filter=negative', icon: 'alert' as const, tone: 'text-red-700 bg-red-50', label: d.negativeStock, value: String(td.stock.negative) },
    td.debts && (td.debts.overdue.USD > 0 || td.debts.overdue.SYP > 0) && {
      href: '/debts',
      icon: 'clock' as const,
      tone: 'text-amber-700 bg-amber-50',
      label: `${d.customersOwe} — ${d.overdue60}`,
      value: [td.debts.overdue.USD ? $(td.debts.overdue.USD) : null, td.debts.overdue.SYP ? money({ currency: 'SYP', minor: td.debts.overdue.SYP }, s.sypUnit, lang) : null].filter(Boolean).join(' · '),
    },
  ].filter((x): x is Exclude<typeof x, false | null> => !!x);

  return (
    <>
      <AsOf />
      <PageTitle title={d.today} sub={dayLabels(td.day, lang).long} />
      {tiles.length > 0 && <div className={`mb-4 grid grid-cols-2 gap-3 ${tiles.length >= 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>{tiles}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        {td.sales && (
          <Section className="lg:col-span-2" icon="chart" title={d.last14} sub={d.inUsd} actions={<Link href="/sales" className="btn btn-sm btn-ghost">{d.viewAll}</Link>}>
            <BarChart
              label={d.last14}
              bars={td.sales.days.map((x) => {
                const l = dayLabels(x.day, lang);
                return { key: x.day, label: l.short, title: l.long, value: x.salesUsd, text: $(x.salesUsd) };
              })}
            />
          </Section>
        )}

        <Section flush icon="alert" title={d.needsAttention} className={td.sales ? '' : 'lg:col-span-3'}>
          {attention.length === 0 ? (
            <Empty icon="checkCircle" text={d.allGood} />
          ) : (
            attention.map((a) => (
              <Link key={a.href + a.label} href={a.href} className="flex items-center gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 hover:bg-ink-25 sm:px-5">
                <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${a.tone}`}><Icon name={a.icon} /></span>
                <span className="min-w-0 flex-1 text-[13.5px] font-semibold text-ink-800">{a.label}</span>
                <b className="num text-[14px] text-ink-900">{a.value}</b>
              </Link>
            ))
          )}
          <div className="flex items-center gap-3 border-t border-ink-100 bg-ink-25 px-4 py-3 sm:px-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-500"><Icon name="exchange" /></span>
            <span className="min-w-0 flex-1 text-[13px] text-ink-600">{d.currentRate}{current && <span className="text-ink-400"> · {ago(current.at, d, now, lang)}</span>}</span>
            <b className="num text-[15px] text-ink-900">{current ? rate(current.rateE4, s.sypUnit) : d.noRate}</b>
          </div>
        </Section>
      </div>

      {cash && cash.boxes.length > 0 && (
        <Section className="mt-4" icon="banknote" title={d.cash} actions={<Link href="/cash" className="btn btn-sm btn-ghost">{d.viewAll}</Link>}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {cash.boxes.map((b) => (
              <div key={b.id} className="rounded-lg border border-ink-150 bg-ink-25 px-3.5 py-3">
                <div className="truncate text-xs font-semibold text-ink-500">{lang === 'en' ? b.nameEn : b.nameAr}</div>
                <div className={`num mt-1 text-start text-[16px] font-bold ${b.amount < 0 ? 'text-red-700' : 'text-ink-900'}`}>{money({ currency: b.currency, minor: b.amount }, s.sypUnit, lang)}</div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {td.stock && td.stock.lowItems.length > 0 && (
        <Section flush className="mt-4" icon="package" title={d.mostBelowMin} actions={<Link href="/stock?filter=low" className="btn btn-sm btn-ghost">{d.viewAll}</Link>}>
          {td.stock.lowItems.map((i) => (
            <Link key={i.id} href={`/items/${i.id}`} className="flex items-center gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 hover:bg-ink-25 sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-ink-900">{i.name}</span>
                <span className="num block text-xs text-ink-500">{i.code}</span>
              </span>
              <span className="text-end">
                <b className="num block text-[14px] text-amber-700">{qty(i.qtyE3)}</b>
                <span className="block text-xs text-ink-500">{d.min} <span className="num">{qty(i.minQtyE3)}</span></span>
              </span>
            </Link>
          ))}
        </Section>
      )}
    </>
  );
}
