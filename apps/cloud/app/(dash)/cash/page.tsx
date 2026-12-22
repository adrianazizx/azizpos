import { countOf, fill, getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { cashOverview, shopSettings } from '@/lib/queries';
import { dateTime, money, usd } from '@/lib/format';
import { Badge, Empty, PageTitle, Section } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/** What every drawer and the safe should hold, and the last shifts with what was short or over (DECISIONS T90). Owner only. */
export default async function CashPage() {
  await requirePerm('admin');
  const lang = await getLang();
  const d = t(lang);
  const db = getPool();
  const [c, s] = await Promise.all([cashOverview(db), shopSettings(db)]);
  const m = (currency: 'USD' | 'SYP', minor: number) => money({ currency, minor }, s.sypUnit, lang);
  return (
    <>
      <AsOf />
      <PageTitle title={d.cash} sub={d.cashSub} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="cash-boxes">
        {c.boxes.map((b) => (
          <div key={b.id} className="rounded-xl border border-ink-150 bg-white px-4 py-3.5 shadow-card">
            <div className="truncate text-xs font-semibold text-ink-500">{lang === 'en' ? b.nameEn : b.nameAr}</div>
            <div className={`num mt-1.5 text-start text-[17px] font-bold ${b.amount < 0 ? 'text-red-700' : 'text-ink-900'}`}>{m(b.currency, b.amount)}</div>
            {b.amount < 0 && <div className="mt-0.5 text-xs text-red-700">{d.belowZero}</div>}
          </div>
        ))}
      </div>
      <Section flush icon="clock" title={d.shifts}>
        {c.shifts.length === 0 ? (
          <Empty icon="clock" text={d.noShifts} />
        ) : (
          c.shifts.map((x) => {
            const off = x.counts.filter((k) => k.variance !== 0);
            return (
              <div key={x.id} className="border-b border-ink-100 px-4 py-3.5 last:border-b-0 sm:px-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold text-ink-900">{x.till}</span>
                  <span className="text-[13px] text-ink-500">{x.closedBy ?? x.openedBy}</span>
                  <span className="ms-auto">
                    {x.closedAt === null ? <Badge tone="green" dot>{d.shiftOpen}</Badge> : off.length === 0 ? <Badge tone="green" icon="check">{d.countMatches}</Badge> : <Badge tone="red">{d.countDiffers}</Badge>}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-ink-500"><bdi>{dateTime(x.openedAt, lang)}</bdi>{x.closedAt !== null && <> — <bdi>{dateTime(x.closedAt, lang)}</bdi></>} · {countOf(x.invoices, 'invoice', lang)} · <span className="num">{usd(x.salesUsd, s.sypUnit, lang)}</span></div>
                {off.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {off.map((k) => (
                      <span key={k.currency} className={`rounded-lg px-2.5 py-1.5 text-[13px] ${k.variance < 0 ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
                        {k.variance < 0 ? d.short : d.over} <b className="num">{m(k.currency, Math.abs(k.variance))}</b> <span className="text-xs opacity-80">{fill(d.countedOf, { counted: m(k.currency, k.counted), expected: m(k.currency, k.expected) })}</span>
                      </span>
                    ))}
                  </div>
                )}
                {x.checks > 1 && <p className="mt-1.5 text-xs text-amber-800">{fill(d.recounted, { n: countOf(x.checks, 'time', lang) })}</p>}
              </div>
            );
          })
        )}
      </Section>
    </>
  );
}
