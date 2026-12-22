import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, onEvent } from '../api';
import { useApp } from '../state';
import { useNavParams } from '../nav';
import { dateTime, moneyInput, parseAmount } from '../lib/format';
import { Badge, Callout, Check, Dialog, Empty, Field, Section, Segmented, SideNav, initials, useAction, useToast } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { LabelTemplatesSection } from '../components/labels';
import { applyLanguage } from '../i18n';
import { scanSound } from '../lib/sound';
import { DEFAULT_API_URL } from '../../../shared/cloud';

const TABS = ['shop', 'currency', 'printing', 'backup', 'sync', 'users', 'roles', 'import', 'updates'] as const;
type Tab = (typeof TABS)[number];
const ICONS: Record<Tab, IconName> = { shop: 'store', currency: 'coins', printing: 'printer', backup: 'database', sync: 'cloud', users: 'users', roles: 'shield', import: 'upload', updates: 'download' };

export function SettingsScreen() {
  const { t } = useTranslation();
  const { can } = useApp();
  const { section } = useNavParams();
  const [tab, setTab] = useState<Tab>(() => (TABS as readonly string[]).includes(section ?? '') ? (section as Tab) : 'shop');
  const item = (key: Tab) => ({ key, label: t(`settings.${key}`), icon: ICONS[key] });
  return (
    <div className="mx-auto grid max-w-6xl grid-cols-[232px_minmax(0,1fr)] items-start gap-6">
      <SideNav
        value={tab}
        onChange={setTab}
        groups={[
          { title: t('settings.groupGeneral'), items: [item('shop'), item('currency'), item('printing')] },
          { title: t('settings.groupData'), items: [item('backup'), item('sync'), ...(can('import.run') ? [item('import')] : [])] },
          ...(can('users.manage') ? [{ title: t('settings.groupPeople'), items: [item('users'), item('roles')] }] : []),
          { title: t('settings.groupSystem'), items: [item('updates')] },
        ]}
      />
      <div className="min-w-0">
        {tab === 'shop' && <ShopTab />}
        {tab === 'currency' && <CurrencyTab />}
        {tab === 'printing' && <PrintingTab />}
        {tab === 'backup' && <BackupTab />}
        {tab === 'sync' && <SyncTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'roles' && <RolesTab />}
        {tab === 'import' && <ImportTab />}
        {tab === 'updates' && <UpdatesTab />}
      </div>
    </div>
  );
}

function useShopSetter() {
  const { refresh } = useApp();
  const act = useAction();
  const { t } = useTranslation();
  return (key: string, value: unknown) => act(async () => { await call('settings.setShop', { key, value }); await refresh(); }, t('common.saved'));
}

function ShopTab() {
  const { t } = useTranslation();
  const { settings, refresh } = useApp();
  const set = useShopSetter();
  const act = useAction();
  const s = settings?.shop ?? ({} as Record<string, unknown>);
  const [f, setF] = useState({ nameAr: String(s['shop.nameAr'] ?? ''), nameEn: String(s['shop.nameEn'] ?? ''), address: String(s['shop.address'] ?? ''), phone: String(s['shop.phone'] ?? ''), footer: String(s['shop.receiptFooter'] ?? '') });
  const [pw, setPw] = useState({ current: '', next: '' });
  // One save, one "Saved".
  const save = () =>
    act(async () => {
      const fields: [string, string][] = [['shop.nameAr', f.nameAr], ['shop.nameEn', f.nameEn], ['shop.address', f.address], ['shop.phone', f.phone], ['shop.receiptFooter', f.footer]];
      for (const [key, value] of fields) await call('settings.setShop', { key, value });
      await refresh();
    }, t('common.saved'));
  const logo = (file: File | undefined) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => void set('shop.logoDataUrl', String(r.result));
    r.readAsDataURL(file);
  };
  const logoUrl = typeof s['shop.logoDataUrl'] === 'string' && s['shop.logoDataUrl'] ? String(s['shop.logoDataUrl']) : null;
  const lang = settings?.device.language ?? 'ar';
  return (
    <div className="space-y-5">
      <Section title={t('settings.shop')} icon="store">
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('setup.shopNameAr')}><input className="input" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
          <Field label={t('setup.shopNameEn')}><input className="input" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
          <Field label={t('settings.address')}><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label={t('settings.phone')}><input className="input num" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label={t('settings.footer')} className="col-span-2"><input className="input" value={f.footer} onChange={(e) => setF({ ...f, footer: e.target.value })} /></Field>
          <div className="col-span-2 flex items-center gap-4">
            <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-ink-300 bg-ink-25">{logoUrl ? <img src={logoUrl} alt="" className="size-full object-contain" /> : <Icon name="store" className="size-6 text-ink-300" />}</span>
            <label className="btn cursor-pointer"><Icon name="upload" />{t('settings.logo')}<input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => logo(e.target.files?.[0])} /></label>
            <button className="btn btn-primary ms-auto min-w-28" onClick={() => void save()}><Icon name="check" />{t('common.save')}</button>
          </div>
        </div>
      </Section>
      <div className="grid grid-cols-2 gap-5">
        <Section title={t('settings.language')} icon="globe">
          <Segmented className="w-full" value={lang} onChange={(l) => void act(async () => { await call('settings.setDevice', { language: l }); applyLanguage(l); await refresh(); })} options={[['ar', 'العربية'], ['en', 'English']]} />
        </Section>
        <Section title={t('settings.changePassword')} icon="key">
          <div className="space-y-2.5">
            <input className="input" type="password" placeholder={t('settings.current')} value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            <input className="input" type="password" placeholder={t('settings.password')} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
            <button className="btn" disabled={!pw.current || !pw.next} onClick={() => void act(async () => { await call('auth.changePassword', pw); setPw({ current: '', next: '' }); }, t('common.saved'))}>{t('common.save')}</button>
          </div>
        </Section>
      </div>
    </div>
  );
}

function CurrencyTab() {
  const { t } = useTranslation();
  const { settings, fmt } = useApp();
  const set = useShopSetter();
  const s = settings?.shop as Record<string, unknown> | undefined;
  if (!s) return null;
  const price = s['currency.priceRounding'] as { stepMinor: number; mode: 'nearest' | 'up' };
  const cash = s['currency.cashRounding'] as { USD: { stepMinor: number; direction: string }; SYP: { stepMinor: number; direction: string } };
  const stepText = (minor: number) => moneyInput({ currency: 'SYP', minor }, fmt);
  const parseStep = (text: string) => parseAmount(text, 'SYP', fmt)?.minor ?? null;
  return (
    <div className="space-y-5">
      <Section title={t('settings.currency')} icon="coins">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <span className="label">{t('settings.sypUnit')}</span>
            <Segmented className="w-full" value={String(s['currency.sypUnit']) as 'new' | 'old'} onChange={(v) => void set('currency.sypUnit', v)} options={[['new', t('settings.sypNew')], ['old', t('settings.sypOld')]]} />
          </div>
          <div>
            <span className="label">{t('settings.digits')}</span>
            <Segmented className="w-full" value={String(s['currency.digits']) as 'latn' | 'arab'} onChange={(v) => void set('currency.digits', v)} options={[['latn', t('settings.latn')], ['arab', t('settings.arab')]]} />
          </div>
          <div>
            <span className="label">{t('settings.defaultInvoiceCurrency')}</span>
            <Segmented className="w-full" value={String(s['currency.defaultInvoiceCurrency']) as 'USD' | 'SYP'} onChange={(v) => void set('currency.defaultInvoiceCurrency', v)} options={[['USD', t('common.usd')], ['SYP', t('common.syp')]]} />
          </div>
          <Field label={t('settings.staleHours')}><input className="input num" defaultValue={String(s['currency.rateStaleHours'])} onBlur={(e) => void set('currency.rateStaleHours', Number(e.target.value) || 24)} /></Field>
        </div>
      </Section>
      <Section title={t('settings.priceStep')} icon="tag">
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('settings.priceStep')}>
            <div className="flex gap-2">
              <input className="input num" defaultValue={stepText(price.stepMinor)} onBlur={(e) => { const v = parseStep(e.target.value); if (v && v > 0) void set('currency.priceRounding', { ...price, stepMinor: v }); }} />
              <select className="input w-40" value={price.mode} onChange={(e) => void set('currency.priceRounding', { ...price, mode: e.target.value })}><option value="nearest">{t('settings.nearest')}</option><option value="up">{t('settings.roundUp')}</option></select>
            </div>
          </Field>
          <Field label={t('settings.cashStep')}>
            <div className="flex gap-2">
              <input className="input num" defaultValue={stepText(cash.SYP.stepMinor)} onBlur={(e) => { const v = parseStep(e.target.value); if (v && v > 0) void set('currency.cashRounding', { ...cash, SYP: { ...cash.SYP, stepMinor: v } }); }} />
              <select className="input w-40" value={cash.SYP.direction} onChange={(e) => void set('currency.cashRounding', { ...cash, SYP: { ...cash.SYP, direction: e.target.value } })}>
                <option value="nearest">{t('settings.nearest')}</option><option value="customer">{t('settings.customerFavour')}</option><option value="shop">{t('settings.shopFavour')}</option>
              </select>
            </div>
          </Field>
          <Field label={t('settings.marginThreshold')}><input className="input num" defaultValue={String(Number(s['currency.marginThresholdBps']) / 100)} onBlur={(e) => void set('currency.marginThresholdBps', Math.trunc(Number(e.target.value) * 100))} /></Field>
          <div className="space-y-3 pt-6">
            <Check label={t('settings.confirmRateOnShift')} checked={!!s['currency.confirmRateOnShiftOpen']} onChange={(v) => void set('currency.confirmRateOnShiftOpen', v)} />
            <Check label={t('settings.allowNegative')} checked={!!s['sales.allowNegativeStock']} onChange={(v) => void set('sales.allowNegativeStock', v)} />
          </div>
        </div>
      </Section>
    </div>
  );
}

function useDeviceSetter() {
  const { refresh } = useApp();
  const act = useAction();
  const { t } = useTranslation();
  return (patch: Record<string, unknown>) => act(async () => { await call('settings.setDevice', patch); await refresh(); }, t('common.saved'));
}

function PrintingTab() {
  const { t } = useTranslation();
  const { settings } = useApp();
  const set = useDeviceSetter();
  const [printers, setPrinters] = useState<{ name: string; displayName: string }[]>([]);
  useEffect(() => void call<typeof printers>('print.printers').then(setPrinters), []);
  const d = settings?.device as Record<string, unknown> | undefined;
  if (!d) return null;
  return (
    <div className="space-y-5">
    <Section title={t('settings.printing')} icon="printer">
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('settings.printer')}>
          <select className="input" value={String(d.printerName ?? '')} onChange={(e) => void set({ printerName: e.target.value || null })}><option value="">—</option>{printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}</select>
        </Field>
        <div>
          <span className="label">{t('settings.driver')}</span>
          <Segmented className="w-full" value={String(d.printerDriver) as 'html' | 'escpos'} onChange={(v) => void set({ printerDriver: v })} options={[['html', t('settings.driverHtml')], ['escpos', t('settings.driverEscpos')]]} />
        </div>
        <div>
          <span className="label">{t('settings.paper')}</span>
          <Segmented className="w-full" value={String(d.paperWidthMm) as '80' | '58'} onChange={(v) => void set({ paperWidthMm: Number(v) })} options={[['80', '80 mm'], ['58', '58 mm']]} />
        </div>
        <Field label={t('settings.copies')}><input className="input num" defaultValue={String(d.receiptCopies)} onBlur={(e) => void set({ receiptCopies: Math.max(1, Number(e.target.value) || 1) })} /></Field>
        <div className="col-span-2 flex gap-8 border-t border-ink-100 pt-4">
          <Check label={t('settings.autoPrint')} checked={!!d.autoPrint} onChange={(v) => void set({ autoPrint: v })} />
          <Check label={t('settings.openDrawer')} checked={!!d.openDrawerOnCash} onChange={(v) => void set({ openDrawerOnCash: v })} />
        </div>
        <div className="col-span-2">
          <span className="label">{t('settings.scanSound')}</span>
          <Segmented value={String(d.scanSound ?? 'errors') as 'off' | 'errors' | 'all'} onChange={(v) => { void set({ scanSound: v }); if (v !== 'off') scanSound('error'); }} options={[['off', t('settings.scanSoundOff')], ['errors', t('settings.scanSoundErrors')], ['all', t('settings.scanSoundAll')]]} />
          <span className="hint">{t('settings.scanSoundHint')}</span>
        </div>
        <div className="col-span-2">
          <span className="label">{t('settings.lockAfter')}</span>
          <Segmented value={String(d.lockAfterMinutes ?? 0)} onChange={(v) => void set({ lockAfterMinutes: Number(v) })} options={[['0', t('settings.lockNever')], ...(['2', '5', '10', '30'] as const).map((n): [string, string] => [n, t('settings.lockMinutes', { n })])]} />
          <span className="hint">{t('settings.lockHint')}</span>
        </div>
      </div>
    </Section>
    <LabelPrinterSection printers={printers} />
    <LabelTemplatesSection />
    </div>
  );
}

function LabelPrinterSection({ printers }: { printers: { name: string; displayName: string }[] }) {
  const { t } = useTranslation();
  const { settings } = useApp();
  const act = useAction();
  const set = useDeviceSetter();
  const d = settings?.device as Record<string, unknown> | undefined;
  if (!d) return null;
  const raw = d.labelDriver === 'tspl' || d.labelDriver === 'zpl';
  return (
    <Section
      title={t('labels.printer')}
      icon="tag"
      actions={<button className="btn" disabled={!d.labelPrinterName} onClick={() => void act(() => call('print.testLabel', {}), t('labels.testSent'))}><Icon name="printer" />{t('labels.test')}</button>}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('labels.printer')}>
          <select className="input" value={String(d.labelPrinterName ?? '')} onChange={(e) => void set({ labelPrinterName: e.target.value || null })}><option value="">—</option>{printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}</select>
        </Field>
        <Field label={t('labels.method')}>
          <select className="input" value={String(d.labelDriver ?? 'html')} onChange={(e) => void set({ labelDriver: e.target.value })}>
            <option value="html">{t('labels.methodHtml')}</option>
            <option value="tspl">{t('labels.methodTspl')}</option>
            <option value="zpl">{t('labels.methodZpl')}</option>
          </select>
        </Field>
        {raw && (
          <>
            <div>
              <span className="label">{t('labels.dpi')}</span>
              <Segmented className="w-full" value={String(d.labelDpi ?? 203) as '203' | '300'} onChange={(v) => void set({ labelDpi: Number(v) })} options={[['203', '203 dpi'], ['300', '300 dpi']]} />
            </div>
            <Field label={t('labels.gap')}><input className="input num" defaultValue={String(d.labelGapMm ?? 2)} onBlur={(e) => void set({ labelGapMm: Math.min(10, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })} /></Field>
            <div className="col-span-2"><Check label={t('labels.flip')} checked={!!d.labelFlip} onChange={(v) => void set({ labelFlip: v })} /></div>
          </>
        )}
        <p className="col-span-2 text-xs text-ink-500">{t('labels.methodHint')}</p>
      </div>
    </Section>
  );
}
function BackupTab() {
  const { t } = useTranslation();
  const { fmt, can, refresh, settings } = useApp();
  const act = useAction();
  const toast = useToast();
  const set = useDeviceSetter();
  const [data, setData] = useState<{ dir: string; files: { file: string; createdAt: number; kind: string; sizeBytes: number }[] } | null>(null);
  const [confirmFile, setConfirmFile] = useState<string | null>(null);
  const load = () => void call<NonNullable<typeof data>>('backup.list').then(setData);
  useEffect(load, []);
  return (
    <div className="space-y-5">
      <Section
        title={t('settings.backup')}
        icon="database"
        actions={<button className="btn btn-primary" onClick={() => void act(async () => { await call('backup.create'); load(); }, t('common.done'))}><Icon name="database" />{t('settings.backupNow')}</button>}
      >
        <div className="grid grid-cols-[1fr_auto] items-end gap-4">
          <Field label={t('settings.backupDir')}>
            <div className="flex gap-2"><input className="input num text-xs" readOnly value={data?.dir ?? ''} /><button className="btn" onClick={() => void act(async () => { await call('backup.chooseDir'); load(); })}>{t('settings.chooseDir')}</button></div>
          </Field>
          <Field label={t('settings.keep')}><input className="input num w-24 text-center" defaultValue={String(settings?.device.backupKeep ?? 14)} onBlur={(e) => void set({ backupKeep: Math.max(1, Number(e.target.value) || 14) })} /></Field>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-100 pt-4">
          {can('backup.restore') && <button className="btn" onClick={() => void act(async () => { const f = await call<string | null>('backup.pickFile'); if (f) { await call('backup.verify', { file: f }); setConfirmFile(f); } })}><Icon name="refresh" />{t('settings.restore')}</button>}
          <button className="btn" onClick={() => void act(async () => { const r = await call<{ rows: number } | null>('backup.exportAll'); if (r) toast(t('common.done')); })}><Icon name="sheet" />{t('settings.exportAll')}</button>
        </div>
      </Section>
      <Section flush title={t('settings.lastBackups')} icon="calendar">
        {!data?.files.length ? <Empty icon="database" text={t('common.none')} /> : (
          <table className="tbl"><tbody>{data.files.map((f) => <tr key={f.file}><td className="num text-xs text-ink-600">{f.file}</td><td><Badge>{t(`settings.backupKind.${f.kind}`, { defaultValue: f.kind })}</Badge></td><td className="text-ink-600">{dateTime(f.createdAt, fmt.lang)}</td><td className="num text-end text-ink-500">{Math.ceil(f.sizeBytes / 1024)} KB</td></tr>)}</tbody></table>
        )}
      </Section>
      {confirmFile && (
        <Dialog title={t('settings.restore')} icon="alert" onClose={() => setConfirmFile(null)} footer={<><button className="btn" onClick={() => setConfirmFile(null)}>{t('common.cancel')}</button><button className="btn btn-danger" onClick={() => void act(async () => { await call('backup.restore', { file: confirmFile }); setConfirmFile(null); await refresh(); }, t('common.done'))}>{t('common.confirm')}</button></>}>
          <Callout tone="amber">{t('settings.restoreConfirm')}</Callout>
          <p className="mt-3 break-all text-xs text-ink-500">{confirmFile}</p>
        </Dialog>
      )}
    </div>
  );
}

function SyncTab() {
  const { t } = useTranslation();
  const { sync, settings, fmt, refresh } = useApp();
  const act = useAction();
  const [apiUrl, setApiUrl] = useState(String(settings?.device.apiUrl ?? DEFAULT_API_URL));
  const [code, setCode] = useState('');
  const [conflicts, setConflicts] = useState<{ id: string; kind: string; entity: string; createdAt: number; resolvedAt: number | null; resolution: string | null; details: unknown }[]>([]);
  const [resolving, setResolving] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const loadConflicts = () => void call<typeof conflicts>('sync.conflicts').then(setConflicts);
  useEffect(loadConflicts, []);
  const st = sync?.status?.state;
  const stateLabel = !sync?.enrolled ? t('header.syncOff') : st === 'syncing' ? t('header.syncing') : st === 'offline' ? t('header.offline') : st === 'error' ? t('header.syncError') : st === 'unauthorised' ? t('header.unauthorised') : t('header.synced');
  const tone = !sync?.enrolled ? 'neutral' : st === 'idle' ? 'green' : st === 'syncing' ? 'blue' : st === 'offline' ? 'amber' : 'red';
  /** "duplicate_barcode" reads as "Same barcode on two records". */
  const conflictKind = (kind: string) => {
    const dup = /^duplicate_(.+)$/.exec(kind);
    if (dup?.[1]) return t('settings.conflictDuplicate', { field: t(`settings.conflictField.${dup[1]}`, { defaultValue: dup[1] }) });
    return t(`settings.conflictKind.${kind}`, { defaultValue: kind });
  };
  return (
    <div className="space-y-5">
      <Section
        title={t('settings.sync')}
        icon="cloud"
        actions={<button className="btn" onClick={() => void act(async () => { await call('sync.now'); await refresh(); })}><Icon name="refresh" />{t('settings.syncNow')}</button>}
      >
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <Badge tone={tone} dot>{stateLabel}</Badge>
          <span className="text-ink-500">{t('header.pending', { n: sync?.pending ?? 0 })}</span>
          <span className="text-ink-500">{t('settings.lastSync')}: <bdi>{dateTime(sync?.status?.lastSuccessAt ?? null, fmt.lang) || '—'}</bdi></span>
        </div>
        {st === 'unauthorised' ? <div className="mt-3"><Callout tone="red" icon="cloudOff">{t('settings.disconnected')}</Callout></div> : sync?.status?.lastError && <div className="mt-3"><Callout tone="red">{st === 'offline' ? t('settings.offlineHint') : sync.status.lastError}</Callout></div>}
      </Section>
      {(!sync?.enrolled || st === 'unauthorised') && (
      <Section title={t(st === 'unauthorised' ? 'settings.reconnect' : 'settings.enrol')} icon="key">
        <div className="grid grid-cols-[1.4fr_1fr_auto] items-end gap-3">
          <Field label={t('settings.apiUrl')}><input className="input num" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} /></Field>
          <Field label={t('settings.enrolCode')}><input className="input num" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <button className="btn btn-primary" onClick={() => void act(async () => { await call('sync.enrol', { apiUrl, code }); setCode(''); await refresh(); }, t('settings.enrolled'))}>{t(st === 'unauthorised' ? 'settings.reconnect' : 'settings.enrol')}</button>
        </div>
      </Section>
      )}
      <Section flush title={t('settings.conflicts')} icon="alert">
        {conflicts.length === 0 ? <Empty icon="checkCircle" text={t('common.none')} /> : (
          <table className="tbl">
            <tbody>
              {conflicts.map((c) => (
                <tr key={c.id}>
                  <td className="text-ink-600">{dateTime(c.createdAt, fmt.lang)}</td>
                  <td>{conflictKind(c.kind)}</td>
                  <td>{t(`settings.entity.${c.entity}`, { defaultValue: c.entity })}</td>
                  <td className="max-w-80 text-xs text-ink-500">
                    <details>
                      <summary className="cursor-pointer select-none">{t('settings.technical')}</summary>
                      <pre dir="ltr" className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all text-start text-[11px]">{JSON.stringify(c.details, null, 2)}</pre>
                    </details>
                  </td>
                  <td className="text-end">
                    {c.resolvedAt ? <Badge tone="green" icon="check">{t('settings.resolved')}{c.resolution ? `: ${c.resolution}` : ''}</Badge> : <button className="btn btn-sm" onClick={() => setResolving(c.id)}>{t('settings.resolve')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      {resolving && (
        <Dialog title={t('settings.resolve')} onClose={() => setResolving(null)} footer={<><button className="btn" onClick={() => setResolving(null)}>{t('common.cancel')}</button><button className="btn btn-primary" disabled={!note.trim()} onClick={() => void act(async () => { await call('sync.resolveConflict', { id: resolving, resolution: note.trim() }); setResolving(null); setNote(''); loadConflicts(); }, t('common.saved'))}>{t('common.save')}</button></>}>
          <Field label={t('settings.resolution')}><input className="input" autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </Dialog>
      )}
    </div>
  );
}

interface UserRow {
  id: string;
  username: string;
  displayName: string;
  roleId: string;
  active: boolean;
  hasPin: boolean;
}
interface RoleRow {
  id: string;
  key: string;
  nameAr: string;
  nameEn: string;
  isSystem: boolean;
  permissions: string[];
  maxDiscountBps: number;
}

function UsersTab() {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [edit, setEdit] = useState<Partial<UserRow> & { password?: string; pin?: string } | null>(null);
  const load = () => {
    void call<UserRow[]>('users.list').then(setUsers);
    void call<RoleRow[]>('roles.list').then(setRoles);
  };
  useEffect(load, []);
  const roleName = (id: string) => { const r = roles.find((x) => x.id === id); return r ? (fmt.lang === 'en' ? r.nameEn : r.nameAr) : ''; };
  return (
    <Section flush title={t('settings.users')} icon="users" actions={<button className="btn btn-primary" onClick={() => setEdit({ active: true, roleId: roles.find((r) => r.key === 'cashier')?.id })}><Icon name="plus" />{t('settings.newUser')}</button>}>
      <table className="tbl">
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className="row-link" onClick={() => setEdit(u)}>
              <td>
                <div className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-full bg-brand-50 text-[13px] font-bold text-brand-800">{initials(u.displayName)}</span>
                  <div>
                    <div className="font-semibold">{u.displayName}</div>
                    <div className="text-xs text-ink-500">{u.username}</div>
                  </div>
                </div>
              </td>
              <td><Badge tone="brand" icon="shield">{roleName(u.roleId)}</Badge></td>
              <td>{u.hasPin && <Badge icon="key">PIN</Badge>}</td>
              <td>{u.active ? <Badge tone="green" dot>{t('common.active')}</Badge> : <Badge>{t('common.inactive')}</Badge>}</td>
              <td className="w-12"><Icon name="chevronLeft" className="size-4 text-ink-300" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <Dialog title={edit.username ?? t('settings.newUser')} icon="user" onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>{t('common.cancel')}</button><button className="btn btn-primary min-w-28" onClick={() => void act(async () => { await call('users.save', { id: edit.id ?? null, username: edit.username, displayName: edit.displayName, roleId: edit.roleId, active: edit.active ?? true, password: edit.password || undefined, pin: edit.pin || undefined }); setEdit(null); load(); }, t('common.saved'))}><Icon name="check" />{t('common.save')}</button></>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settings.username')}><input className="input" value={edit.username ?? ''} onChange={(e) => setEdit({ ...edit, username: e.target.value })} /></Field>
            <Field label={t('settings.displayName')}><input className="input" value={edit.displayName ?? ''} onChange={(e) => setEdit({ ...edit, displayName: e.target.value })} /></Field>
            <Field label={t('settings.role')} className="col-span-2"><select className="input" value={edit.roleId ?? ''} onChange={(e) => setEdit({ ...edit, roleId: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{fmt.lang === 'en' ? r.nameEn : r.nameAr}</option>)}</select></Field>
            <Field label={t('settings.password')}><input className="input" type="password" value={edit.password ?? ''} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></Field>
            <Field label={t('settings.pin')}><input className="input" type="password" inputMode="numeric" value={edit.pin ?? ''} onChange={(e) => setEdit({ ...edit, pin: e.target.value })} /></Field>
            <div className="col-span-2"><Check label={t('common.active')} checked={edit.active ?? true} onChange={(v) => setEdit({ ...edit, active: v })} /></div>
          </div>
        </Dialog>
      )}
    </Section>
  );
}

function RolesTab() {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [perms, setPerms] = useState<string[]>([]);
  const [edit, setEdit] = useState<Partial<RoleRow> | null>(null);
  const load = () => {
    void call<RoleRow[]>('roles.list').then(setRoles);
    void call<string[]>('permissions.list').then(setPerms);
  };
  useEffect(load, []);
  return (
    <Section flush title={t('settings.roles')} icon="shield" actions={<button className="btn btn-primary" onClick={() => setEdit({ key: '', nameAr: '', nameEn: '', permissions: ['sale.create'], maxDiscountBps: 0 })}><Icon name="plus" />{t('settings.newRole')}</button>}>
      <table className="tbl">
        <tbody>
          {roles.map((r) => (
            <tr key={r.id} className={r.key !== 'owner' ? 'row-link' : ''} onClick={() => r.key !== 'owner' && setEdit(r)}>
              <td className="font-semibold">{fmt.lang === 'en' ? r.nameEn : r.nameAr}</td>
              <td><Badge>{r.permissions.length} {t('settings.permissions')}</Badge></td>
              <td className="w-12">{r.key === 'owner' ? <Icon name="lock" className="size-4 text-ink-300" /> : <Icon name="chevronLeft" className="size-4 text-ink-300" />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <Dialog title={edit.nameAr || t('settings.newRole')} icon="shield" onClose={() => setEdit(null)} wide footer={<><button className="btn" onClick={() => setEdit(null)}>{t('common.cancel')}</button><button className="btn btn-primary min-w-28" onClick={() => void act(async () => { await call('roles.save', { id: edit.id ?? null, key: edit.key || `custom_${Date.now()}`, nameAr: edit.nameAr, nameEn: edit.nameEn || edit.nameAr, permissions: edit.permissions, maxDiscountBps: edit.maxDiscountBps ?? 0 }); setEdit(null); load(); }, t('common.saved'))}><Icon name="check" />{t('common.save')}</button></>}>
          <div className="mb-4 grid grid-cols-3 gap-3">
            <Field label={t('common.nameAr')}><input className="input" value={edit.nameAr ?? ''} onChange={(e) => setEdit({ ...edit, nameAr: e.target.value })} /></Field>
            <Field label={t('common.nameEn')}><input className="input" value={edit.nameEn ?? ''} onChange={(e) => setEdit({ ...edit, nameEn: e.target.value })} /></Field>
            <Field label={t('settings.maxDiscount')}><input className="input num" value={String((edit.maxDiscountBps ?? 0) / 100)} onChange={(e) => setEdit({ ...edit, maxDiscountBps: Math.max(0, Math.min(10_000, Math.trunc(Number(e.target.value) * 100) || 0)) })} /></Field>
          </div>
          <div className="label">{t('settings.permissions')}</div>
          <div className="grid grid-cols-3 gap-x-4 gap-y-2.5 rounded-xl border border-ink-150 p-4">
            {perms.map((p) => (
              <Check key={p} label={t(`permissions.${p}`)} checked={!!edit.permissions?.includes(p)} onChange={(v) => setEdit({ ...edit, permissions: v ? [...(edit.permissions ?? []), p] : (edit.permissions ?? []).filter((x) => x !== p) })} />
            ))}
          </div>
        </Dialog>
      )}
    </Section>
  );
}

const ITEM_FIELDS = ['code', 'nameAr', 'nameEn', 'barcode', 'unit', 'category', 'cost', 'price', 'currency', 'quantity', 'minQty'];
const PARTY_FIELDS = ['code', 'nameAr', 'nameEn', 'phone', 'address', 'balanceUsd', 'balanceSyp', 'creditLimitUsd'];
/** What each import column is called on screen. */
const FIELD_LABELS: Record<string, string> = {
  code: 'common.code', nameAr: 'common.nameAr', nameEn: 'common.nameEn', barcode: 'catalog.barcode', unit: 'common.unit', category: 'catalog.category',
  cost: 'settings.field.cost', price: 'common.price', currency: 'common.currency', quantity: 'settings.field.quantity', minQty: 'catalog.minQty',
  phone: 'settings.phone', address: 'settings.address', balanceUsd: 'settings.field.balanceUsd', balanceSyp: 'settings.field.balanceSyp', creditLimitUsd: 'parties.creditLimit',
};

function ImportTab() {
  const { t } = useTranslation();
  const act = useAction();
  const toast = useToast();
  const [file, setFile] = useState<{ file: string; name: string; sheets: { name: string; headers: string[]; sample: string[][]; rowCount: number }[] } | null>(null);
  const [target, setTarget] = useState<'items' | 'customers' | 'suppliers'>('items');
  const [sheet, setSheet] = useState('');
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [opts, setOpts] = useState({ defaultCurrency: 'USD' as 'USD' | 'SYP', sypUnit: 'new' as 'new' | 'old', updateExisting: false });
  const [report, setReport] = useState<{ rows: { row: number; action: string; errors: string[]; code: string }[]; summary: Record<string, number> } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const current = file?.sheets.find((s) => s.name === sheet);
  const fields = target === 'items' ? ITEM_FIELDS : PARTY_FIELDS;

  useEffect(() => onEvent((e) => e.type === 'import-progress' && setProgress(`${String(e.done)} / ${String(e.total)}`)), []);
  useEffect(() => {
    if (current) void call<Record<string, number>>('import.guess', { target, headers: current.headers }).then(setMapping);
  }, [current, target]);

  const options = () => ({ target, sheet, mapping, ...opts });
  return (
    <div className="space-y-5">
      <Section title={t('settings.import')} icon="upload">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented value={target} onChange={setTarget} options={[['items', t('settings.items')], ['customers', t('settings.customers')], ['suppliers', t('settings.suppliers')]]} />
            <button className="btn" onClick={() => void act(async () => { const f = await call<typeof file>('import.pickFile'); if (f) { setFile(f); setSheet(f.sheets[0]?.name ?? ''); setReport(null); } })}><Icon name="sheet" />{t('settings.chooseFile')}</button>
            {file && <Badge tone="brand" icon="file">{file.name}</Badge>}
          </div>
          <div className="grid grid-cols-3 items-end gap-3">
            {file && <Field label={t('settings.sheet')}><select className="input" value={sheet} onChange={(e) => setSheet(e.target.value)}>{file.sheets.map((s) => <option key={s.name}>{s.name}</option>)}</select></Field>}
            <Field label={t('common.currency')}><select className="input" value={opts.defaultCurrency} onChange={(e) => setOpts({ ...opts, defaultCurrency: e.target.value as 'USD' | 'SYP' })}><option value="USD">USD</option><option value="SYP">SYP</option></select></Field>
            <Field label={t('settings.fileSypUnit')}><select className="input" value={opts.sypUnit} onChange={(e) => setOpts({ ...opts, sypUnit: e.target.value as 'new' | 'old' })}><option value="new">{t('settings.sypNew')}</option><option value="old">{t('settings.sypOld')}</option></select></Field>
          </div>
          <Check label={t('settings.updateExisting')} checked={opts.updateExisting} onChange={(v) => setOpts({ ...opts, updateExisting: v })} />
        </div>
      </Section>
      {current && (
        <Section title={t('settings.mapping')} sub={`${t('settings.rows')}: ${current.rowCount}`} icon="grid">
          <div className="grid grid-cols-4 gap-3">
            {fields.map((f) => (
              <Field key={f} label={t(FIELD_LABELS[f] ?? f, { defaultValue: f })}>
                <select className="input" value={mapping[f] ?? ''} onChange={(e) => { const m = { ...mapping }; if (e.target.value === '') delete m[f]; else m[f] = Number(e.target.value); setMapping(m); }}>
                  <option value="">{t('settings.ignore')}</option>
                  {current.headers.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2 border-t border-ink-100 pt-4">
            <button className="btn" onClick={() => void act(async () => setReport(await call<NonNullable<typeof report>>('import.dryRun', { file: file?.file, options: options() })))}><Icon name="search" />{t('settings.dryRun')}</button>
            <button className="btn btn-primary" disabled={!report || report.summary.error === report.rows.length} onClick={() => void act(async () => { setProgress('…'); const r = await call<NonNullable<typeof report>>('import.run', { file: file?.file, options: options() }); setReport(r); setProgress(null); toast(t('common.done')); })}><Icon name="upload" />{t('settings.runImport')}</button>
            {progress && <span className="num text-[13px] text-ink-500">{progress}</span>}
          </div>
        </Section>
      )}
      {report && (
        <Section flush title={t('settings.dryRun')} icon="checkCircle">
          <div className="flex flex-wrap gap-2 px-5 py-3">
            <Badge tone="green">{t('settings.create')}: {report.summary.create ?? 0}</Badge>
            <Badge tone="blue">{t('settings.update')}: {report.summary.update ?? 0}</Badge>
            <Badge>{t('settings.skip')}: {report.summary.skip ?? 0}</Badge>
            <Badge tone="red">{t('settings.error')}: {report.summary.error ?? 0}</Badge>
          </div>
          <div className="max-h-80 overflow-auto border-t border-ink-100">
            <table className="tbl"><tbody>{report.rows.filter((r) => r.errors.length).map((r) => <tr key={r.row}><td className="num text-ink-500">{r.row}</td><td className="num">{r.code}</td><td>{t(`settings.${r.action}`)}</td><td className="text-red-700">{r.errors.map((e) => t(e)).join('، ')}</td></tr>)}</tbody></table>
          </div>
        </Section>
      )}
    </div>
  );
}

function UpdatesTab() {
  const { t } = useTranslation();
  const { info } = useApp();
  const act = useAction();
  const [state, setState] = useState<{ kind: string; version?: string; percent?: number; message?: string }>({ kind: 'idle' });
  useEffect(() => {
    void call<typeof state>('update.state').then(setState);
    return onEvent((e) => e.type === 'update-status' && setState(e.state as typeof state));
  }, []);
  return (
    <Section title={t('settings.updates')} icon="download">
      <div className="flex items-center gap-4">
        <div>
          <div className="text-xs text-ink-500">{t('app.version')}</div>
          <div className="num text-start text-[26px] font-bold">{info?.version}</div>
        </div>
        <div className="ms-auto">
          {state.kind === 'ready' ? <Badge tone="green" icon="check">{t('settings.updateReady', { version: state.version })}</Badge> : state.kind === 'downloading' ? <Badge tone="blue">{t('settings.updateState.downloading')} <span className="num">{`${state.percent ?? 0}%`}</span></Badge> : state.kind === 'error' ? <Badge tone="red">{t('settings.updateState.error')}{state.message ? `: ${state.message}` : ''}</Badge> : state.kind !== 'idle' ? <Badge>{t(`settings.updateState.${state.kind}`, { defaultValue: state.kind })}</Badge> : null}
        </div>
      </div>
      <div className="mt-4 flex gap-2 border-t border-ink-100 pt-4">
        <button className="btn" onClick={() => void act(async () => setState(await call('update.check')))}><Icon name="refresh" />{t('settings.checkUpdates')}</button>
        <button className="btn btn-primary" disabled={state.kind !== 'ready'} onClick={() => void act(async () => { const r = await call<{ ok: boolean; reason?: string }>('update.install'); if (!r.ok && r.reason) throw new Error(t(r.reason)); })}><Icon name="download" />{t('settings.installUpdate')}</button>
        <button className="btn" onClick={() => void act(async () => { const r = await call<{ ok: boolean; reason?: string }>('update.fromFile'); if (!r.ok && r.reason && r.reason !== 'cancelled') throw new Error(t(r.reason)); })}><Icon name="upload" />{t('settings.fromUsb')}</button>
      </div>
    </Section>
  );
}
