import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { NavCtx, NavParamsCtx, OpenPartyCtx, type NavParams, type Screen } from '../nav';
import { ageText as age, rate as fmtRate } from '../lib/format';
import { Icon, type IconName } from '../components/icons';
import { initials, isDialogOpen } from '../components/ui';
import { Sale } from './Sale';
import { ShiftScreen } from './Shift';
import { Catalog } from './Catalog';
import { Parties } from './Parties';
import { Purchases } from './Purchases';
import { StockScreen } from './Stock';
import { Vouchers } from './Vouchers';
import { Rates } from './Rates';
import { Reports } from './Reports';
import { Home } from './Home';
import { SettingsScreen } from './Settings';
import { Invoices } from './Invoices';
import { PartyPage } from './PartyPage';

const ICONS: Record<Screen, IconName> = {
  home: 'trend', sale: 'cart', shift: 'clock', invoices: 'receipt', catalog: 'box', stock: 'layers', purchases: 'truck', parties: 'users', vouchers: 'wallet', rates: 'exchange', reports: 'chart', settings: 'sliders',
};

const readCollapsed = () => {
  try {
    return localStorage.getItem('azizpos.nav.collapsed') === '1';
  } catch {
    return false;
  }
};

/** Back to the names at the login screen. The open sale, delivery and count are kept for this user (T53). */
function useSwitchUser() {
  const { setSession } = useApp();
  return useCallback(() => call('auth.logout').then(() => setSession(null)), [setSession]);
}

/** Ctrl+L switches the user from anywhere; and after the till's idle minutes (a setting, off at first) it locks itself. */
function useLock() {
  const { settings } = useApp();
  const lock = useSwitchUser();
  const minutes = Number(settings?.device.lockAfterMinutes ?? 0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyL' && !e.shiftKey && !e.altKey && !isDialogOpen()) {
        e.preventDefault();
        void lock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lock]);
  useEffect(() => {
    if (!minutes) return;
    let last = Date.now();
    const seen = () => {
      last = Date.now();
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, seen, { capture: true, passive: true });
    const h = setInterval(() => {
      if (Date.now() - last >= minutes * 60_000) void lock();
    }, 5_000);
    return () => {
      clearInterval(h);
      for (const e of events) window.removeEventListener(e, seen, { capture: true });
    };
  }, [minutes, lock]);
}

function Sidebar({ screen, setScreen, collapsed, setCollapsed }: { screen: Screen; setScreen: (s: Screen) => void; collapsed: boolean; setCollapsed: (v: boolean) => void }) {
  const { t } = useTranslation();
  const { can, session, settings, info, fmt } = useApp();
  const groups: { title: string; items: [Screen, boolean][] }[] = [
    // Home sits above the groups, without a heading of its own (keeps the menu within 768 px).
    { title: '', items: [['home', can('reports.view')]] },
    // Invoices: anyone who sells or reads reports (DECISIONS T65).
    { title: t('nav.groupSell'), items: [['sale', can('sale.create')], ['invoices', can('sale.create') || can('reports.view')], ['shift', can('shift.manage')]] },
    { title: t('nav.groupGoods'), items: [['catalog', true], ['stock', can('stock.adjust') || can('stocktake.post')], ['purchases', can('purchase.post')]] },
    { title: t('nav.groupMoney'), items: [['parties', true], ['vouchers', can('voucher.post') || can('journal.post')], ['rates', true]] },
    { title: t('nav.groupManage'), items: [['reports', can('reports.view')], ['settings', true]] },
  ];
  const shopName = String(settings?.shop['shop.nameAr'] ?? t('app.name'));
  const switchUser = useSwitchUser();
  return (
    <aside className={`flex shrink-0 flex-col bg-ink-950 text-ink-300 transition-[width] duration-150 ${collapsed ? 'w-[68px]' : 'w-[236px]'}`}>
      <div className={`flex h-14 items-center gap-2.5 ${collapsed ? 'justify-center' : 'px-4'}`}>
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-500 text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.15)]"><Icon name="store" className="size-[18px]" /></span>
        {!collapsed && (
          <div className="min-w-0">
            <div className="truncate text-[14px] font-bold text-white">{shopName}</div>
            <div className="text-[11px] text-ink-400">{info?.identity?.deviceName ?? t('app.name')}</div>
          </div>
        )}
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pt-3 pb-3">
        {groups.map((g, gi) => {
          const items = g.items.filter(([, ok]) => ok);
          if (!items.length) return null;
          return (
            <div key={gi}>
              {g.title && (!collapsed ? <div className="mb-1 px-2.5 text-[11px] font-semibold tracking-wide text-ink-500">{g.title}</div> : <div className="mx-2 mb-2 border-t border-white/10" />)}
              <div className="flex flex-col gap-0.5">
                {items.map(([k]) => {
                  const active = screen === k;
                  return (
                    <button
                      key={k}
                      onClick={() => setScreen(k)}
                      title={collapsed ? t(`nav.${k}`) : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`group relative flex h-9 items-center gap-3 rounded-lg text-[13.5px] font-medium transition ${collapsed ? 'justify-center' : 'px-2.5'} ${active ? 'bg-white/[0.09] text-white' : 'text-ink-300 hover:bg-white/[0.05] hover:text-white'}`}
                    >
                      {active && <span className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-brand-400" />}
                      <Icon name={ICONS[k]} className={`size-[18px] ${active ? 'text-brand-300' : 'text-ink-400 group-hover:text-ink-200'}`} />
                      {!collapsed && <span className="truncate">{t(`nav.${k}`)}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-white/[0.07] px-3 py-2.5">
        <div className={`flex items-center gap-2.5 ${collapsed ? 'flex-col' : ''}`}>
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white/10 text-[13px] font-bold text-white">{initials(session?.displayName ?? '')}</span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-white">{session?.displayName}</div>
              <div className="truncate text-[11px] text-ink-400">{fmt.lang === 'en' ? session?.roleNameEn : session?.roleNameAr}</div>
            </div>
          )}
          {collapsed && (
            <button className="grid size-8 place-items-center rounded-lg text-ink-400 hover:bg-white/10 hover:text-white" title={t('nav.switchUser')} aria-label={t('nav.switchUser')} onClick={() => void switchUser()}>
              <Icon name="logout" />
            </button>
          )}
        </div>
        {/* One row for both, so the whole menu still fits a 768 px screen. */}
        <div className="mt-1.5 flex items-center gap-1.5">
          {!collapsed && (
            <button className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-white/[0.06] px-2.5 text-[12.5px] font-semibold text-ink-200 hover:bg-white/[0.12] hover:text-white" title="Ctrl+L" onClick={() => void switchUser()}>
              <Icon name="logout" />
              <span className="truncate">{t('nav.switchUser')}</span>
            </button>
          )}
          <button className={`grid h-8 place-items-center rounded-lg text-ink-500 hover:bg-white/[0.05] hover:text-ink-200 ${collapsed ? 'w-full' : 'w-9 shrink-0'}`} onClick={() => setCollapsed(!collapsed)} title={collapsed ? t('nav.expand') : t('nav.collapse')} aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}>
            <Icon name="panel" />
          </button>
        </div>
      </div>
    </aside>
  );
}

function TopBar({ screen, setScreen, partyOpen }: { screen: Screen; setScreen: (s: Screen, p?: NavParams) => void; partyOpen: boolean }) {
  const { t } = useTranslation();
  const { rate, shift, sync, fmt, settings, info } = useApp();
  const staleHours = Number(settings?.shop['currency.rateStaleHours'] ?? 24);
  const stale = rate ? rate.ageMs > staleHours * 3_600_000 : true;
  const s = sync?.status?.state;
  const syncLabel = !sync?.enrolled ? t('header.syncOff') : s === 'syncing' ? t('header.syncing') : s === 'offline' ? t('header.offline') : s === 'error' ? t('header.syncError') : s === 'unauthorised' ? t('header.unauthorised') : t('header.synced');
  const syncTone = !sync?.enrolled ? 'text-ink-400' : s === 'idle' ? 'text-emerald-600' : s === 'syncing' ? 'text-sky-600' : s === 'offline' ? 'text-amber-600' : 'text-red-600';
  const syncTitle = [syncLabel, sync?.enrolled ? t('header.pending', { n: sync?.pending ?? 0 }) : null, info?.identity?.deviceCode, sync?.status?.lastError].filter(Boolean).join(' · ');
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-ink-150 bg-white px-5">
      <Icon name={partyOpen ? 'users' : ICONS[screen]} className="size-5 text-ink-400" />
      <h1 className="text-[16px] font-bold text-ink-900">{t(partyOpen ? 'nav.parties' : `nav.${screen}`)}</h1>
      <div className="ms-auto flex items-center gap-2">
        <button onClick={() => setScreen('rates')} title={stale ? t('header.stale') : undefined} className={`flex h-9 items-center gap-2 rounded-lg border px-3 transition ${stale ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100' : 'border-ink-150 bg-ink-25 text-ink-700 hover:bg-ink-50'}`}>
          <Icon name={stale ? 'alert' : 'exchange'} className={`size-4 ${stale ? 'text-amber-600' : 'text-ink-400'}`} />
          <span className="text-xs text-ink-500">{t('header.rate')}</span>
          <b className="num text-[15px] text-ink-900">{rate ? fmtRate(rate.rateE4, fmt) : t('header.noRate')}</b>
          {rate && <span className="text-[11px] text-ink-400">{rate.ageMs < 60_000 ? t('header.setNow') : t('header.setAgo', { age: age(rate.ageMs, t) })}</span>}
        </button>
        <button onClick={() => setScreen('shift')} className={`flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px] font-semibold transition ${shift ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-ink-150 bg-ink-25 text-ink-500 hover:bg-ink-50'}`}>
          <span className={`size-2 rounded-full ${shift ? 'bg-emerald-500' : 'bg-ink-300'}`} />
          {shift ? t('header.shiftOpen') : t('header.noShift')}
        </button>
        {/* A till that is not enrolled has nothing to sync: no chip (Settings → Sync still shows it). */}
        {sync?.enrolled && (
        <div data-testid="sync-chip" className={`flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium ${syncTone} ${s === 'unauthorised' ? 'cursor-pointer bg-red-50' : ''}`} title={s === 'unauthorised' ? t('settings.disconnectedHint') : syncTitle} onClick={s === 'unauthorised' ? () => setScreen('settings', { section: 'sync' }) : undefined}>
          <Icon name={!sync?.enrolled || s === 'offline' ? 'cloudOff' : 'cloud'} className={`size-[18px] ${s === 'syncing' ? 'animate-pulse' : ''}`} />
          <span className="hidden xl:inline">{syncLabel}</span>
          {sync?.enrolled && (sync.pending ?? 0) > 0 && <span className="num rounded-full bg-ink-100 px-1.5 text-[11px] text-ink-600">{sync.pending}</span>}
          {sync?.enrolled && (
            <button className="grid size-7 place-items-center rounded-md text-ink-400 hover:bg-ink-100 hover:text-ink-700" onClick={() => void call('sync.now')} aria-label={t('settings.syncNow')}>
              <Icon name="refresh" className="size-3.5" />
            </button>
          )}
        </div>
        )}
      </div>
    </header>
  );
}

export function Shell() {
  const { t } = useTranslation();
  const { can } = useApp();
  useLock();
  // Cashiers and the owner at the till land on Sale; back-office users on Home (or Catalog).
  const [{ screen, params }, setNav] = useState<{ screen: Screen; params: NavParams }>(() => ({ screen: can('sale.create') ? 'sale' : can('reports.view') ? 'home' : 'catalog', params: {} }));
  // A customer's page over the current screen; the screen stays mounted underneath (DECISIONS T65).
  const [partyPage, setPartyPage] = useState<string | null>(null);
  const setScreen = useCallback((s: Screen, p: NavParams = {}) => {
    setPartyPage(null);
    setNav({ screen: s, params: p });
  }, []);
  const closeParty = useCallback(() => setPartyPage(null), []);
  useEffect(() => {
    if (!partyPage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDialogOpen() && !e.defaultPrevented) closeParty();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [partyPage, closeParty]);
  const [collapsed, setCollapsedState] = useState(readCollapsed);
  const setCollapsed = (v: boolean) => {
    setCollapsedState(v);
    try {
      localStorage.setItem('azizpos.nav.collapsed', v ? '1' : '0');
    } catch {
      /* the preference is optional */
    }
  };
  return (
    <NavCtx.Provider value={setScreen}>
      <NavParamsCtx.Provider value={params}>
      <OpenPartyCtx.Provider value={setPartyPage}>
      <div className="flex h-full">
        <Sidebar screen={screen} setScreen={setScreen} collapsed={collapsed} setCollapsed={setCollapsed} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar screen={screen} setScreen={setScreen} partyOpen={!!partyPage} />
          <main key={`${screen}|${params.report ?? ''}|${params.section ?? ''}`} className={`min-h-0 min-w-0 flex-1 ${partyPage ? 'hidden' : ''} ${screen === 'sale' ? 'overflow-hidden p-4' : 'overflow-auto p-6'}`}>
            {screen === 'home' && <Home />}
            {screen === 'sale' && <Sale />}
            {screen === 'invoices' && <Invoices />}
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
          {partyPage && (
            <main className="min-h-0 min-w-0 flex-1 overflow-auto p-6">
              <PartyPage key={partyPage} partyId={partyPage} backTo={t(`nav.${screen}`)} onBack={closeParty} />
            </main>
          )}
        </div>
      </div>
      </OpenPartyCtx.Provider>
      </NavParamsCtx.Provider>
    </NavCtx.Provider>
  );
}
