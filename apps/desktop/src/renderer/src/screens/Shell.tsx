import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { call } from '../api';
import { useApp } from '../state';
import { rate as fmtRate } from '../lib/format';
import { Sale } from './Sale';
import { ShiftScreen } from './Shift';
import { Catalog } from './Catalog';
import { Parties } from './Parties';
import { Purchases } from './Purchases';
import { StockScreen } from './Stock';
import { Vouchers } from './Vouchers';
import { Rates } from './Rates';
import { Reports } from './Reports';
import { SettingsScreen } from './Settings';

type Screen = 'sale' | 'shift' | 'catalog' | 'parties' | 'purchases' | 'stock' | 'vouchers' | 'rates' | 'reports' | 'settings';

function age(ms: number, t: TFunction): string {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return t('age.minutes', { n: m });
  if (m < 48 * 60) return t('age.hours', { n: Math.floor(m / 60) });
  return t('age.days', { n: Math.floor(m / 1440) });
}

function Header() {
  const { t } = useTranslation();
  const { rate, session, shift, sync, fmt, settings, setSession, info } = useApp();
  const staleHours = Number(settings?.shop['currency.rateStaleHours'] ?? 24);
  const stale = rate ? rate.ageMs > staleHours * 3_600_000 : true;
  const s = sync?.status?.state;
  const syncLabel = !sync?.enrolled ? t('header.syncOff') : s === 'syncing' ? t('header.syncing') : s === 'offline' ? t('header.offline') : s === 'error' ? t('header.syncError') : s === 'unauthorised' ? t('header.unauthorised') : t('header.synced');
  const syncColor = !sync?.enrolled ? 'bg-slate-400' : s === 'idle' ? 'bg-emerald-500' : s === 'syncing' ? 'bg-sky-500 animate-pulse' : s === 'offline' ? 'bg-amber-500' : 'bg-red-500';
  return (
    <header className="flex items-center gap-4 border-b border-slate-200 bg-white px-4 py-2 text-sm">
      <div className="font-bold text-emerald-700">{String(settings?.shop['shop.nameAr'] ?? t('app.name'))}</div>
      <div className={`rounded-lg px-3 py-1 ${stale ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-emerald-900'}`} title={stale ? t('header.stale') : ''}>
        {t('header.rate')}: <b className="num text-base">{rate ? fmtRate(rate.rateE4, fmt) : t('header.noRate')}</b>
        {rate && <span className="ms-2 text-xs opacity-70">{t('header.setAgo', { age: age(rate.ageMs, t) })}</span>}
      </div>
      <div className={`rounded-lg px-2 py-1 ${shift ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>{shift ? t('header.shiftOpen') : t('header.noShift')}</div>
      <div className="flex items-center gap-2" title={sync?.status?.lastError ?? ''}>
        <span className={`inline-block size-2.5 rounded-full ${syncColor}`} />
        {syncLabel}
        <span className="text-xs text-slate-500">{t('header.pending', { n: sync?.pending ?? 0 })}</span>
        {sync?.enrolled && <button className="text-xs text-emerald-700 hover:underline" onClick={() => void call('sync.now')}>↻</button>}
      </div>
      <div className="ms-auto flex items-center gap-3">
        <span className="text-slate-500">{info?.identity?.deviceCode}</span>
        <span className="font-semibold">{session?.displayName}</span>
        <button className="btn" onClick={() => void call('auth.logout').then(() => setSession(null))}>{t('nav.logout')}</button>
      </div>
    </header>
  );
}

export function Shell() {
  const { t } = useTranslation();
  const { can } = useApp();
  const [screen, setScreen] = useState<Screen>('sale');
  const nav: [Screen, string, boolean][] = [
    ['sale', t('nav.sale'), can('sale.create')],
    ['shift', t('nav.shift'), can('shift.manage')],
    ['catalog', t('nav.catalog'), true],
    ['parties', t('nav.parties'), true],
    ['purchases', t('nav.purchases'), can('purchase.post')],
    ['stock', t('nav.stock'), can('stock.adjust') || can('stocktake.post')],
    ['vouchers', t('nav.vouchers'), can('voucher.post') || can('journal.post')],
    ['rates', t('nav.rates'), true],
    ['reports', t('nav.reports'), can('reports.view')],
    ['settings', t('nav.settings'), true],
  ];
  return (
    <div className="flex h-full flex-col">
      <Header />
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-44 shrink-0 flex-col gap-0.5 border-e border-slate-200 bg-white p-2">
          {nav.filter(([, , ok]) => ok).map(([k, label]) => (
            <button key={k} onClick={() => setScreen(k)} className={`rounded-lg px-3 py-2 text-start text-sm font-medium ${screen === k ? 'bg-emerald-600 text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
              {label}
            </button>
          ))}
        </nav>
        <main className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
          {screen === 'sale' && <Sale />}
          {screen === 'shift' && <ShiftScreen />}
          {screen === 'catalog' && <Catalog />}
          {screen === 'parties' && <Parties />}
          {screen === 'purchases' && <Purchases />}
          {screen === 'stock' && <StockScreen />}
          {screen === 'vouchers' && <Vouchers />}
          {screen === 'rates' && <Rates />}
          {screen === 'reports' && <Reports />}
          {screen === 'settings' && <SettingsScreen />}
        </main>
      </div>
    </div>
  );
}
