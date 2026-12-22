import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { Check, Field, Segmented, useAction } from '../components/ui';
import { Icon } from '../components/icons';
import { applyLanguage } from '../i18n';
import { DEFAULT_API_URL } from '../../../shared/cloud';

/** The dark panel beside the login and setup forms: shop name, tagline, today's date. */
export function BrandPanel() {
  const { t, i18n } = useTranslation();
  const { settings, info } = useApp();
  const name = settings?.shop['shop.nameAr'] ? String(settings.shop['shop.nameAr']) : t('app.name');
  const today = new Date().toLocaleDateString(i18n.language === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="relative flex flex-col justify-between overflow-hidden bg-ink-950 p-10 text-white">
      <div aria-hidden className="pointer-events-none absolute -end-24 -top-24 size-96 rounded-full bg-brand-600/25 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -start-16 size-96 rounded-full bg-brand-400/10 blur-3xl" />
      <div className="relative flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl bg-brand-500 shadow-[inset_0_-2px_0_rgb(0_0_0/0.15)]"><Icon name="store" className="size-[22px]" /></span>
        <span className="text-[15px] font-semibold text-ink-300">{t('app.name')}</span>
      </div>
      <div className="relative">
        <div className="text-[36px] leading-tight font-bold">{name}</div>
        <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-ink-400">{t('login.tagline')}</p>
      </div>
      <div className="relative flex items-center justify-between text-[13px] text-ink-500">
        <span>{today}</span>
        {info?.version && <span className="num">v{info.version}</span>}
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="grid grid-cols-2 gap-3">
      <legend className="mb-2.5 text-[13px] font-bold text-ink-700">{title}</legend>
      {children}
    </fieldset>
  );
}

export function Setup() {
  const { t, i18n } = useTranslation();
  const { refresh } = useApp();
  const act = useAction();
  const [mode, setMode] = useState<'new' | 'join'>('new');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ shopNameAr: '', shopNameEn: '', ownerUsername: 'owner', ownerDisplayName: '', ownerPassword: '', ownerPin: '', deviceCode: 'T1', deviceName: 'الصندوق ١', rate: '' });
  const [j, setJ] = useState({ apiUrl: DEFAULT_API_URL, code: '' });
  const [bad, setBad] = useState<Partial<Record<keyof typeof f, string>>>({});
  const [showSecrets, setShowSecrets] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setF({ ...f, [k]: e.target.value });
    if (bad[k]) setBad({ ...bad, [k]: undefined });
  };
  /** What is missing or wrong, box by box; the first one gets the cursor. */
  const check = (): boolean => {
    const b: typeof bad = {};
    if (!f.shopNameAr.trim()) b.shopNameAr = t('setup.need.shopName');
    if (!/^[\p{L}\p{N}._-]{2,40}$/u.test(f.ownerUsername.trim())) b.ownerUsername = t('setup.need.username');
    if (f.ownerPassword.length < 6) b.ownerPassword = t('setup.need.password');
    if (f.ownerPin && !/^\d{4,8}$/.test(f.ownerPin)) b.ownerPin = t('setup.need.pin');
    if (!f.deviceCode.trim()) b.deviceCode = t('setup.need.deviceCode');
    if (!f.deviceName.trim()) b.deviceName = t('setup.need.deviceName');
    if (!parseRate(f.rate)) b.rate = t('setup.need.rate');
    setBad(b);
    const first = Object.keys(b)[0];
    if (first) setTimeout(() => document.querySelector<HTMLInputElement>(`[data-setup="${first}"]`)?.focus(), 0);
    return !first;
  };
  const box = (k: keyof typeof f, extra = '') => ({ 'data-setup': k, className: `input ${extra} ${bad[k] ? '!border-red-400' : ''}`, 'aria-invalid': !!bad[k], value: f[k], onChange: set(k) });
  const why = (k: keyof typeof f, hint?: string) => (bad[k] ? <span className="font-semibold text-red-600">{bad[k]}</span> : hint);

  const create = () =>
    act(async () => {
      if (!check()) return;
      setBusy(true);
      try {
        const rate = parseRate(f.rate);
        if (!rate) throw new Error(t('errors.invalid_rate'));
        await call('setup.newShop', {
          shopNameAr: f.shopNameAr,
          shopNameEn: f.shopNameEn,
          ownerUsername: f.ownerUsername,
          ownerDisplayName: f.ownerDisplayName || f.ownerUsername,
          ownerPassword: f.ownerPassword,
          ownerPin: f.ownerPin || null,
          deviceCode: f.deviceCode,
          deviceName: f.deviceName,
          initialRateE4: rate,
        });
        await refresh();
      } finally {
        setBusy(false);
      }
    });

  const join = () =>
    act(async () => {
      setBusy(true);
      try {
        await call('setup.join', j);
        await refresh();
      } finally {
        setBusy(false);
      }
    });

  return (
    <div className="grid h-full grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
      <BrandPanel />
      <div className="overflow-auto px-10 py-10">
        <div className="mx-auto max-w-2xl">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-[26px] font-bold text-ink-900">{t('setup.title')}</h1>
              <p className="mt-1 text-[14px] text-ink-500">{t('setup.welcome')}</p>
            </div>
            <button className="btn" onClick={() => applyLanguage(i18n.language === 'ar' ? 'en' : 'ar')}><Icon name="globe" />{i18n.language === 'ar' ? 'English' : 'العربية'}</button>
          </div>
          <Segmented size="lg" className="mb-6 w-full" value={mode} onChange={setMode} options={[['new', <><Icon name="store" />{t('setup.newShop')}</>], ['join', <><Icon name="cloud" />{t('setup.joinShop')}</>]]} />
          {mode === 'new' ? (
            <div className="card space-y-7 p-6">
              <Group title={t('setup.sectionShop')}>
                <Field label={t('setup.shopNameAr')} hint={why('shopNameAr')}><input {...box('shopNameAr')} autoFocus /></Field>
                <Field label={t('setup.shopNameEn')}><input className="input" dir="ltr" value={f.shopNameEn} onChange={set('shopNameEn')} /></Field>
              </Group>
              <Group title={t('setup.sectionOwner')}>
                <Field label={t('setup.ownerUsername')} hint={why('ownerUsername')}><input {...box('ownerUsername')} /></Field>
                <Field label={t('setup.ownerName')}><input className="input" value={f.ownerDisplayName} onChange={set('ownerDisplayName')} /></Field>
                <Field label={t('setup.ownerPassword')} hint={why('ownerPassword')}><input {...box('ownerPassword')} type={showSecrets ? 'text' : 'password'} /></Field>
                <Field label={t('setup.ownerPin')} hint={why('ownerPin', t('setup.pinHint'))}><input {...box('ownerPin')} type={showSecrets ? 'text' : 'password'} inputMode="numeric" /></Field>
                <div className="col-span-2"><Check label={t('setup.showSecrets')} checked={showSecrets} onChange={setShowSecrets} /></div>
              </Group>
              <Group title={t('setup.sectionDevice')}>
                <Field label={t('setup.deviceCode')} hint={why('deviceCode')}><input {...box('deviceCode')} /></Field>
                <Field label={t('setup.deviceName')} hint={why('deviceName')}><input {...box('deviceName')} /></Field>
              </Group>
              <Group title={t('setup.sectionRate')}>
                <Field label={t('setup.initialRate')} hint={why('rate', t('setup.rateHint'))}><input {...box('rate', 'input-lg num text-center text-lg font-semibold')} placeholder="115" /></Field>
              </Group>
              <div className="flex justify-end border-t border-ink-100 pt-5">
                <button className="btn btn-primary btn-lg min-w-44" disabled={busy} onClick={() => void create()}><Icon name="check" />{busy ? t('common.loading') : t('setup.create')}</button>
              </div>
            </div>
          ) : (
            <div className="card space-y-4 p-6">
              <p className="text-[13.5px] text-ink-600">{t('setup.joinHint')}</p>
              <Field label={t('setup.apiUrl')}><input className="input num" value={j.apiUrl} onChange={(e) => setJ({ ...j, apiUrl: e.target.value })} /></Field>
              <Field label={t('setup.enrolCode')}><input className="input input-lg num text-center text-lg tracking-widest" value={j.code} onChange={(e) => setJ({ ...j, code: e.target.value })} /></Field>
              <div className="flex justify-end border-t border-ink-100 pt-5">
                <button className="btn btn-primary btn-lg" disabled={busy} onClick={() => void join()}><Icon name="download" />{busy ? t('common.loading') : t('setup.join')}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
