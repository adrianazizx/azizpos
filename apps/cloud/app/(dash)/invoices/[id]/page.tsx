import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { can } from '@/lib/perms';
import { getPool } from '@/lib/db';
import { invoiceDetail, shopSettings } from '@/lib/queries';
import { dateTime, dayKey, money, qty, rate, unitPrice, usd } from '@/lib/format';
import { Badge, Callout, PageTitle, Section } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/** A sales invoice or return as the till wrote it: lines, how it was paid, and its returns (DECISIONS T90). */
export default async function Invoice({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm('sales');
  const lang = await getLang();
  const d = t(lang);
  const { id } = await params;
  const db = getPool();
  const costs = can(user, 'costs');
  const [x, s] = await Promise.all([invoiceDetail(db, decodeURIComponent(id), { costs }), shopSettings(db)]);
  if (!x) notFound();
  const m = (minor: number, currency = x.currency) => money({ currency, minor }, s.sypUnit, lang);
  const isReturn = x.type === 'sales_return';
  const link = (o: { id: string; number: string | null }) => <Link key={o.id} href={`/invoices/${o.id}`} className="num font-bold text-brand-700 underline">{o.number}</Link>;
  return (
    <>
      <AsOf />
      <PageTitle
        back={{ href: `/sales/${dayKey(x.at)}`, label: d.back }}
        title={<span className="flex flex-wrap items-center gap-2">{d.docTypes[x.type]} <span className="num">{x.number}</span></span>}
        sub={
          <span className="flex flex-wrap items-center gap-x-2">
            <bdi>{dateTime(x.at, lang)}</bdi>
            {x.cashier && <span>· {d.soldBy} {x.cashier}</span>}
          </span>
        }
      />
      {(x.original || x.returnedBy.length > 0) && (
        <div className="mb-4">
          <Callout tone="blue" icon="undo">
            {x.original && <>{d.returnOf} {link(x.original)}</>}
            {x.returnedBy.length > 0 && <span className="flex flex-wrap gap-x-2">{d.returnedIn} {x.returnedBy.map(link)}</span>}
          </Callout>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Section flush className="lg:col-span-2" icon="box" title={x.customer ? (x.partyId && can(user, 'debts') ? <Link href={`/parties/${x.partyId}`} className="text-brand-700 hover:underline">{x.customer}</Link> : x.customer) : d.walkIn}>
          {x.lines.map((l, i) => (
            <div key={i} className="flex items-start gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink-900">{lang === 'en' ? l.nameEn ?? l.name : l.name}</span>
                <span className="block text-xs text-ink-500"><span className="num">{qty(l.qtyE3)}</span> {l.unit} × <span className="num">{unitPrice(x.currency, l.unitPriceE4, s.sypUnit, lang)}</span></span>
              </span>
              <span className="text-end">
                <b className="num block text-[14px] text-ink-900">{m(l.net)}</b>
                {l.profitUsd !== null && <span className={`block text-xs ${l.profitUsd < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{d.profit} <span className="num">{usd(l.profitUsd, s.sypUnit, lang)}</span></span>}
              </span>
            </div>
          ))}
        </Section>
        <section className="card h-fit space-y-2 text-[13.5px]">
          {x.discounts > 0 && <Line label={d.discounts} value={`−${m(x.discounts)}`} />}
          <Line label={d.total} value={m(x.total)} big />
          {x.currency !== 'USD' && <Line label={d.inUsd} value={usd(x.totalUsd, s.sypUnit, lang)} />}
          {x.payments.map((p) => <Line key={p.currency} label={p.minor < 0 ? d.paidOut : d.paidIn} value={m(Math.abs(p.minor), p.currency)} />)}
          {x.debtUsd > 0 && <Line label={isReturn ? d.offAccount : d.creditGiven} value={usd(x.debtUsd, s.sypUnit, lang)} tone="text-amber-800" />}
          {x.profitUsd !== null && <Line label={d.profit} value={usd(x.profitUsd, s.sypUnit, lang)} tone={x.profitUsd < 0 ? 'text-red-700' : 'text-emerald-700'} />}
          <Line label={d.rates} value={rate(x.rateE4, s.sypUnit)} />
          {x.notes && <p className="border-t border-ink-100 pt-2 text-ink-600"><Badge>{d.note}</Badge> {x.notes}</p>}
        </section>
      </div>
    </>
  );
}

function Line({ label, value, big, tone }: { label: string; value: string; big?: boolean; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-ink-500">{label}</span>
      <span className={`num ${big ? 'text-[20px] font-bold text-ink-900' : `font-semibold ${tone ?? 'text-ink-800'}`}`}>{value}</span>
    </div>
  );
}
