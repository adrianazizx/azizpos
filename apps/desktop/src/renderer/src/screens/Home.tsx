import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toArabicDigits } from '@azizpos/core';
import type { Dashboard } from '../../../shared/dashboard';
import type { SetupProgress, SetupStep } from '../../../shared/setupProgress';
import { call } from '../api';
import { useApp } from '../state';
import { useNav, type NavParams, type Screen } from '../nav';
import { ageText, bps, money, qty as fmtQty } from '../lib/format';
import { Callout, Section, Stat, useErrorText } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { BarChart } from '../components/BarChart';

const BACKUP_OLD_MS = 2 * 86_400_000;

const STEP: Record<SetupStep, { icon: IconName; go: [Screen, NavParams?] }> = {
  items: { icon: 'box', go: ['catalog'] },
  users: { icon: 'users', go: ['settings', { section: 'users' }] },
  printer: { icon: 'printer', go: ['settings', { section: 'printing' }] },
  backup: { icon: 'database', go: ['settings', { section: 'backup' }] },
  cloud: { icon: 'cloud', go: ['settings', { section: 'sync' }] },
  shift: { icon: 'clock', go: ['shift'] },
};

/** What a new shop still has to do, for the owner, until it is done or hidden (DECISIONS T89). */
function SetupChecklist() {
  const { t } = useTranslation();
  const nav = useNav();
  const [p, setP] = useState<SetupProgress | null>(null);
  useEffect(() => void call<SetupProgress>('setup.progress').then(setP).catch(() => undefined), []);
  if (!p?.show) return null;
  const done = p.steps.filter((s) => s.done).length;
  return (
    <Section
      flush
      icon="checkCircle"
      title={t('checklist.title', { done, of: p.steps.length })}
      sub={t('checklist.hint')}
      actions={<button className="btn btn-sm btn-ghost" onClick={() => void call('setup.dismissProgress').then(() => setP(null))}>{t('checklist.hide')}</button>}
    >
      <div className="grid gap-px bg-ink-100 sm:grid-cols-2 lg:grid-cols-3" data-testid="setup-checklist">
        {p.steps.map((s) => (
          <button key={s.key} disabled={s.done} className="group flex items-center gap-3 bg-white px-5 py-3 text-start enabled:hover:bg-ink-25" onClick={() => nav(STEP[s.key].go[0], STEP[s.key].go[1])}>
            <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${s.done ? 'bg-emerald-50 text-emerald-600' : 'bg-ink-100 text-ink-500'}`}><Icon name={s.done ? 'check' : STEP[s.key].icon} /></span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[13.5px] font-semibold ${s.done ? 'text-ink-400 line-through' : 'text-ink-900'}`}>{t(`checklist.${s.key}`)}</span>
              {!s.done && <span className="block text-xs text-ink-500">{t(`checklist.${s.key}Hint`)}</span>}
            </span>
          </button>
        ))}
      </div>
    </Section>
  );
}

interface Attention {
  key: string;
  tone: 'red' | 'amber';
  icon: IconName;
  text: string;
  go: [Screen, NavParams?];
}

/** The owner's overview of today: sales, cash, and what needs attention. Read-only. */
export function Home() {
  const { t } = useTranslation();
  const { fmt, rate, settings, sync, session } = useApp();
  const nav = useNav();
  const errText = useErrorText();
  const [d, setD] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setBusy(true);
    call<Dashboard>('dashboard.today')
      .then((r) => {
        setD(r);
        setError(null);
      })
      .catch((e: unknown) => setError(errText(e)))
      .finally(() => setBusy(false));
  }, [errText]);
  useEffect(load, [load]);

  const locale = fmt.lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB';
  const digits = (s: string) => (fmt.digits === 'arab' ? toArabicDigits(s) : s);
  const usd = (minor: number) => money({ currency: 'USD', minor }, fmt);
  const syp = (minor: number) => money({ currency: 'SYP', minor }, fmt);
  const dayDate = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))).toLocaleDateString(locale, opts);

  if (!d) {
    return (
      <div className="mx-auto max-w-[1180px]">
        {error ? <Callout tone="red">{error}</Callout> : <div className="flex items-center gap-3 py-16 text-ink-500"><span className="size-5 animate-spin rounded-full border-2 border-ink-200 border-t-brand-600" />{t('common.loading')}</div>}
      </div>
    );
  }

  const staleHours = Number(settings?.shop['currency.rateStaleHours'] ?? 24);
  const a = d.attention;
  const attention: Attention[] = [];
  if (!rate) attention.push({ key: 'rate', tone: 'red', icon: 'exchange', text: t('home.noRate'), go: ['rates'] });
  else if (rate.ageMs > staleHours * 3_600_000) attention.push({ key: 'rate', tone: 'amber', icon: 'exchange', text: t('home.staleRate', { age: ageText(rate.ageMs, t) }), go: ['rates'] });
  const s = sync?.status?.state;
  if (sync?.enrolled && (s === 'error' || s === 'unauthorised')) attention.push({ key: 'sync', tone: 'red', icon: 'cloudOff', text: t('home.syncError'), go: ['settings', { section: 'sync' }] });
  if (a.negativeStock) attention.push({ key: 'neg', tone: 'red', icon: 'layers', text: t('home.negativeStock', { n: a.negativeStock }), go: ['reports', { report: 'negative_stock' }] });
  if (a.expired) attention.push({ key: 'expired', tone: 'red', icon: 'calendar', text: t('home.expired', { n: a.expired }), go: ['reports', { report: 'batch_stock' }] });
  if (a.lowStock) attention.push({ key: 'low', tone: 'amber', icon: 'package', text: t('home.lowStock', { n: a.lowStock }), go: ['reports', { report: 'low_stock' }] });
  if (a.expiringSoon) attention.push({ key: 'soon', tone: 'amber', icon: 'calendar', text: t('home.expiringSoon', { n: a.expiringSoon }), go: ['reports', { report: 'batch_stock' }] });
  if (a.overdue.USD > 0 || a.overdue.SYP > 0) {
    const amount = [a.overdue.USD > 0 ? usd(a.overdue.USD) : null, a.overdue.SYP > 0 ? syp(a.overdue.SYP) : null].filter(Boolean).join(' + ');
    attention.push({ key: 'overdue', tone: 'amber', icon: 'users', text: t('home.overdue', { amount }), go: ['reports', { report: 'receivables_ageing' }] });
  }
  if (a.lastBackupAt === null) attention.push({ key: 'backup', tone: 'amber', icon: 'database', text: t('home.noBackup'), go: ['settings', { section: 'backup' }] });
  else if (Date.now() - a.lastBackupAt > BACKUP_OLD_MS) attention.push({ key: 'backup', tone: 'amber', icon: 'database', text: t('home.oldBackup', { age: ageText(Date.now() - a.lastBackupAt, t) }), go: ['settings', { section: 'backup' }] });

  const td = d.today;
  const tiles = [
    <Stat key="sales" icon="cart" tone="brand" label={t('home.salesToday')} value={usd(td.salesUsd)} sub={t('home.counts', { invoices: digits(String(td.invoices)), returns: digits(String(td.returns)) })} />,
    <Stat key="avg" icon="receipt" label={t('home.average')} value={td.averageUsd === null ? '—' : usd(td.averageUsd)} sub={t('home.averageSub')} />,
    ...(td.profitUsd !== null ? [<Stat key="profit" icon="trend" tone={td.profitUsd < 0 ? 'bad' : 'good'} label={t('home.profit')} value={usd(td.profitUsd)} sub={td.marginBps === null ? ' ' : t('home.margin', { m: bps(td.marginBps) })} />] : []),
    <Stat key="credit" icon="users" label={t('home.credit')} value={usd(td.creditUsd)} sub={t('home.creditSub')} />,
    <Stat key="owed" icon="wallet" label={t('home.receivables')} value={usd(a.receivables.USD)} sub={[a.receivables.SYP ? syp(a.receivables.SYP) : null, t('home.customersOwing', { n: digits(String(a.customersOwing)) })].filter(Boolean).join(' · ')} />,
  ];
  const go = (x: Attention['go']) => nav(x[0], x[1]);

  return (
    <div className="mx-auto max-w-[1180px] space-y-4" data-testid="home">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-[20px] font-bold text-ink-900">{t('home.hello', { name: session?.displayName ?? '' })}</h2>
          <div className="text-[13px] text-ink-500">{dayDate(d.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
        </div>
        <button className="btn" onClick={load} disabled={busy}><Icon name="refresh" className={busy ? 'animate-spin' : ''} />{t('common.refresh')}</button>
      </div>
      {error && <Callout tone="red">{error}</Callout>}
      <SetupChecklist />

      <div className={`grid grid-cols-2 gap-3 ${tiles.length === 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>{tiles}</div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section className="lg:col-span-2" icon="chart" title={t('home.chart')} sub={t('home.inUsd')} actions={<button className="btn btn-sm btn-ghost" onClick={() => nav('reports', { report: 'sales_by_day' })}>{t('home.viewReport')}<Icon name="chevronRight" /></button>}>
          <BarChart
            label={t('home.chart')}
            format={usd}
            bars={d.days.map((x) => ({ key: x.day, label: digits(String(Number(x.day.slice(8, 10)))), title: x.day === d.day ? `${t('home.today')} — ${dayDate(x.day, { weekday: 'long', day: 'numeric', month: 'long' })}` : dayDate(x.day, { weekday: 'long', day: 'numeric', month: 'long' }), value: x.salesUsd }))}
          />
        </Section>
        <Section flush icon="alert" title={t('home.attention')}>
          {attention.length === 0 ? (
            <div className="flex items-center gap-3 px-5 py-6 text-[13.5px] text-emerald-700"><Icon name="checkCircle" className="size-5" />{t('home.allGood')}</div>
          ) : (
            <ul className="divide-y divide-ink-100">
              {attention.map((x) => (
                <li key={x.key}>
                  <button className="group flex w-full items-center gap-3 px-5 py-3 text-start hover:bg-ink-25" onClick={() => go(x.go)}>
                    <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${x.tone === 'red' ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}><Icon name={x.icon} /></span>
                    <span className="min-w-0 flex-1 text-[13.5px] font-medium text-ink-800">{x.text}</span>
                    <Icon name="chevronRight" className="size-4 text-ink-300 group-hover:text-ink-500" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {d.cashBoxes.length > 0 && (
          <Section className="lg:col-span-2" icon="banknote" title={t('home.cash')}>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              {d.cashBoxes.map((b) => (
                <div key={b.id} className="rounded-lg border border-ink-150 bg-ink-25 px-3.5 py-3">
                  <div className="truncate text-xs font-semibold text-ink-500">{fmt.lang === 'en' ? b.nameEn : b.nameAr}</div>
                  <div className={`num mt-1 text-start text-[17px] font-bold ${b.amount < 0 ? 'text-red-700' : 'text-ink-900'}`}>{money({ currency: b.currency, minor: b.amount }, fmt)}</div>
                </div>
              ))}
            </div>
          </Section>
        )}
        <Section flush className={d.cashBoxes.length > 0 ? '' : 'lg:col-span-3'} icon="package" title={t('home.lowItems')} actions={a.lowStock > 0 && <button className="btn btn-sm btn-ghost" onClick={() => nav('reports', { report: 'low_stock' })}>{t('home.viewAll')}</button>}>
          {d.lowStockItems.length === 0 ? (
            <div className="px-5 py-6 text-[13px] text-ink-500">{t('home.noLowItems')}</div>
          ) : (
            <table className="tbl">
              <thead><tr><th>{t('reports.col.item')}</th><th className="w-16 text-end">{t('common.qty')}</th><th className="w-20 text-end">{t('home.min')}</th></tr></thead>
              <tbody>
                {d.lowStockItems.map((r) => (
                  <tr key={r.code}>
                    <td className="max-w-0"><div className="truncate font-medium text-ink-800"><bdi>{r.label}</bdi></div><div className="num text-xs text-ink-400">{r.code}</div></td>
                    <td className={`num text-end font-semibold ${r.qty < 0 ? 'text-red-600' : 'text-amber-700'}`}>{fmtQty(r.qty, fmt)}</td>
                    <td className="num text-end text-ink-500">{fmtQty(r.minQty, fmt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    </div>
  );
}
