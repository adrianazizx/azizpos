import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { Field, Tabs, useAction } from '../components/ui';
import { applyLanguage } from '../i18n';

export function Setup() {
  const { t, i18n } = useTranslation();
  const { refresh } = useApp();
  const act = useAction();
  const [mode, setMode] = useState<'new' | 'join'>('new');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ shopNameAr: '', shopNameEn: '', ownerUsername: 'owner', ownerDisplayName: '', ownerPassword: '', ownerPin: '', deviceCode: 'T1', deviceName: 'الصندوق ١', rate: '' });
  const [j, setJ] = useState({ apiUrl: 'https://', code: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const create = () =>
    act(async () => {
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
    <div className="mx-auto max-w-xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t('setup.title')}</h1>
        <button className="btn" onClick={() => applyLanguage(i18n.language === 'ar' ? 'en' : 'ar')}>{i18n.language === 'ar' ? 'English' : 'العربية'}</button>
      </div>
      <p className="mb-4 text-slate-600">{t('setup.welcome')}</p>
      <div className="card">
        <Tabs value={mode} onChange={setMode} tabs={[['new', t('setup.newShop')], ['join', t('setup.joinShop')]]} />
        {mode === 'new' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('setup.shopNameAr')}><input className="input" value={f.shopNameAr} onChange={set('shopNameAr')} autoFocus /></Field>
            <Field label={t('setup.shopNameEn')}><input className="input" value={f.shopNameEn} onChange={set('shopNameEn')} /></Field>
            <Field label={t('setup.ownerUsername')}><input className="input" value={f.ownerUsername} onChange={set('ownerUsername')} /></Field>
            <Field label={t('setup.ownerName')}><input className="input" value={f.ownerDisplayName} onChange={set('ownerDisplayName')} /></Field>
            <Field label={t('setup.ownerPassword')}><input className="input" type="password" value={f.ownerPassword} onChange={set('ownerPassword')} /></Field>
            <Field label={t('setup.ownerPin')}><input className="input" type="password" inputMode="numeric" value={f.ownerPin} onChange={set('ownerPin')} /></Field>
            <Field label={t('setup.deviceCode')}><input className="input" value={f.deviceCode} onChange={set('deviceCode')} /></Field>
            <Field label={t('setup.deviceName')}><input className="input" value={f.deviceName} onChange={set('deviceName')} /></Field>
            <Field label={t('setup.initialRate')} className="col-span-2"><input className="input num" value={f.rate} onChange={set('rate')} placeholder="115" /></Field>
            <div className="col-span-2 flex justify-end">
              <button className="btn btn-primary" disabled={busy} onClick={() => void create()}>{busy ? t('common.loading') : t('setup.create')}</button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-slate-500">{t('setup.joinHint')}</p>
            <Field label={t('setup.apiUrl')}><input className="input num" value={j.apiUrl} onChange={(e) => setJ({ ...j, apiUrl: e.target.value })} /></Field>
            <Field label={t('setup.enrolCode')}><input className="input num" value={j.code} onChange={(e) => setJ({ ...j, code: e.target.value })} /></Field>
            <div className="flex justify-end">
              <button className="btn btn-primary" disabled={busy} onClick={() => void join()}>{busy ? t('common.loading') : t('setup.join')}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
