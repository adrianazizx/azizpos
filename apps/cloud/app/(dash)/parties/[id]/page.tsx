import { notFound } from 'next/navigation';
import { whatsappLink } from '@azizpos/core';
import { Icon } from '@azizpos/ui/icons';
import { fill, getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { partyDetail, shopSettings } from '@/lib/queries';
import { date, money, usd } from '@/lib/format';
import { Empty, PageTitle, Section } from '@/components/ui';
import { AsOf } from '@/components/as-of';

/** A customer's or supplier's statement per currency, newest first, with the running balance. */
export default async function Party({ params }: { params: Promise<{ id: string }> }) {
  await requirePerm('debts');
  const lang = await getLang();
  const d = t(lang);
  const { id } = await params;
  const db = getPool();
  const [p, s] = await Promise.all([partyDetail(db, decodeURIComponent(id)), shopSettings(db)]);
  if (!p) notFound();
  const name = lang === 'en' ? p.nameEn ?? p.nameAr : p.nameAr;
  // The balance as a WhatsApp message (T88): it opens written, and the person presses send. Only what they owe or are owed.
  const net = (['USD', 'SYP'] as const).map((c) => ({ c, v: p.statements.filter((x) => x.currency === c).reduce((a, x) => a + x.closing, 0) })).filter((x) => x.v !== 0);
  const balance = net.map((x) => money({ currency: x.c, minor: Math.abs(x.v) }, s.sypUnit, lang)).join(' + ');
  const message = [fill(d.waHello, { name }), net.length === 0 ? fill(d.waSettled, { shop: s.name }) : fill(net.every((x) => x.v < 0) ? d.waWeOwe : d.waOwes, { shop: s.name, balance })].join('\n');
  const wa = p.kind === 'supplier' ? null : whatsappLink(p.phone, message);
  return (
    <>
      <AsOf />
      <PageTitle
        actions={
          (wa || p.phone) && (
            <>
              {p.phone && <a href={`tel:${p.phone}`} className="btn btn-icon" aria-label={d.call}><Icon name="phone" /></a>}
              {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="btn btn-soft">{d.whatsapp}</a>}
            </>
          )
        }
        back={{ href: '/debts', label: d.back }}
        title={name}
        sub={
          <span className="flex flex-wrap gap-x-3">
            <span className="num">{p.code}</span>
            {p.phone && <a href={`tel:${p.phone}`} className="num text-brand-700">{p.phone}</a>}
            {p.creditLimitUsd !== null && <span>{d.creditLimit} {usd(p.creditLimitUsd, s.sypUnit, lang)}</span>}
          </span>
        }
      />
      {p.statements.length === 0 && <section className="card"><Empty icon="book" text={d.noDebts} /></section>}
      <div className="flex flex-col gap-4">
        {p.statements.map((st) => {
          const fmt = (minor: number) => money({ currency: st.currency, minor }, s.sypUnit, lang);
          const owed = st.role === 'receivable' ? st.closing : -st.closing;
          return (
            <Section flush key={`${st.role}|${st.currency}`} icon="book" title={`${d.statement} · ${st.role === 'receivable' ? d.customers : d.suppliers} · ${st.currency}`} sub={<span className="num font-semibold text-ink-800">{d.balance}: {fmt(owed)}</span>}>
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr><th>{d.date}</th><th>{d.details}</th><th className="num text-end">{d.debit}</th><th className="num text-end">{d.creditCol}</th><th className="num text-end">{d.balance}</th></tr>
                  </thead>
                  <tbody>
                    {st.lines.map((l, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap text-ink-600">{date(l.date, lang)}</td>
                        <td>
                          <div className="text-[13px] font-semibold text-ink-800">{l.type ? d.docTypes[l.type] ?? l.type : l.memo ?? ''} <span className="num text-ink-500">{l.number ?? ''}</span></div>
                          {l.type && l.memo && <div className="text-xs text-ink-500">{l.memo}</div>}
                        </td>
                        <td className="num text-end">{l.debit ? fmt(l.debit) : ''}</td>
                        <td className="num text-end">{l.credit ? fmt(l.credit) : ''}</td>
                        <td className="num text-end font-semibold">{fmt(l.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {st.more && <p className="border-t border-ink-100 px-4 py-2 text-xs text-ink-500 sm:px-5">{d.olderLines}</p>}
            </Section>
          );
        })}
      </div>
    </>
  );
}
