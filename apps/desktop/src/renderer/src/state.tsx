import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SyncStatus } from '@azizpos/sync';
import { call, onEvent } from './api';
import { applyLanguage } from './i18n';
import type { Fmt } from './lib/format';

export interface AppInfo {
  version: string;
  db: { kind: 'ok' } | { kind: 'damaged'; messages: string[] } | { kind: 'newer'; message: string };
  setUp: boolean;
  needsJoin: boolean;
  identity: { deviceId: string; deviceCode: string; deviceName: string; branchId: string } | null;
  platform: string;
  dataDir: string;
}

export interface SessionInfo {
  userId: string;
  username: string;
  displayName: string;
  roleKey: string;
  roleNameAr: string;
  roleNameEn: string;
  permissions: string[];
  maxDiscountBps: number;
}

export interface Settings {
  shop: Record<string, unknown> & {
    'currency.sypUnit': 'new' | 'old';
    'currency.digits': 'latn' | 'arab';
    'currency.defaultInvoiceCurrency': 'USD' | 'SYP';
    'currency.rateStaleHours': number;
    'currency.confirmRateOnShiftOpen': boolean;
    'sales.defaultPriceLevelId': string;
    'shop.nameAr': string;
  };
  device: Record<string, unknown> & { language: 'ar' | 'en'; printerName: string | null; apiUrl: string | null; syncEnabled: boolean };
}

export interface RateInfo {
  id: string;
  rateE4: number;
  effectiveAt: number;
  ageMs: number;
}

interface AppState {
  info: AppInfo | null;
  session: SessionInfo | null;
  settings: Settings | null;
  rate: RateInfo | null;
  shift: { id: string; openedAt: number } | null;
  sync: { status: SyncStatus | null; pending: number; enrolled: boolean } | null;
  fmt: Fmt;
  can: (p: string) => boolean;
  refresh: () => Promise<void>;
  refreshInfo: () => Promise<void>;
  setSession: (s: SessionInfo | null) => void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [rate, setRate] = useState<RateInfo | null>(null);
  const [shift, setShift] = useState<AppState['shift']>(null);
  const [sync, setSync] = useState<AppState['sync']>(null);

  const refreshInfo = useCallback(async () => {
    const i = await call<AppInfo>('app.info');
    setInfo(i);
  }, []);

  const refresh = useCallback(async () => {
    const i = await call<AppInfo>('app.info');
    setInfo(i);
    if (i.db.kind !== 'ok' || !i.setUp) return;
    const [s, r, sh, sy, sess] = await Promise.all([
      call<Settings>('settings.get'),
      call<RateInfo | null>('rates.current'),
      call<AppState['shift']>('shifts.current'),
      call<AppState['sync']>('sync.status'),
      call<SessionInfo | null>('auth.session'),
    ]);
    setSettings(s);
    setRate(r);
    setShift(sh);
    setSync(sy);
    setSession(sess);
    if (s.device.language !== i18n.language) applyLanguage(s.device.language);
  }, [i18n]);

  useEffect(() => {
    void refresh();
    const off = onEvent((e) => {
      if (e.type === 'sync-status') void call<AppState['sync']>('sync.status').then(setSync);
      if (e.type === 'db-damaged') void refresh();
    });
    const online = () => void call('sync.online', { online: true });
    window.addEventListener('online', online);
    const timer = setInterval(() => {
      void call<RateInfo | null>('rates.current').then(setRate).catch(() => undefined);
      void call<AppState['sync']>('sync.status').then(setSync).catch(() => undefined);
    }, 30_000);
    return () => {
      off();
      window.removeEventListener('online', online);
      clearInterval(timer);
    };
  }, [refresh]);

  const fmt: Fmt = useMemo(
    () => ({ sypUnit: settings?.shop['currency.sypUnit'] ?? 'new', digits: settings?.shop['currency.digits'] ?? 'latn', lang: (i18n.language as 'ar' | 'en') ?? 'ar' }),
    [settings, i18n.language],
  );
  const can = useCallback((p: string) => !!session?.permissions.includes(p), [session]);

  return <Ctx.Provider value={{ info, session, settings, rate, shift, sync, fmt, can, refresh, refreshInfo, setSession }}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('AppProvider missing');
  return v;
}
