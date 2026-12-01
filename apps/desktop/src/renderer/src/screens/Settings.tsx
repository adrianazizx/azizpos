import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, onEvent } from '../api';
import { useApp } from '../state';
import { dateTime, moneyInput, parseAmount } from '../lib/format';
import { Check, Dialog, Field, Tabs, useAction, useToast } from '../components/ui';
import { applyLanguage } from '../i18n';

type Tab = 'shop' | 'currency' | 'printing' | 'backup' | 'sync' | 'users' | 'roles' | 'import' | 'updates';

export function SettingsScreen() {
  const { t } = useTranslation();
  const { can } = useApp();
  const [tab, setTab] = useState<Tab>('shop');
  const tabs: [Tab, string][] = [
    ['shop', t('settings.shop')],
    ['currency', t('settings.currency')],
    ['printing', t('settings.printing')],
    ['backup', t('settings.backup')],
    ['sync', t('settings.sync')],
    ...(can('users.manage') ? ([['users', t('settings.users')], ['roles', t('settings.roles')]] as [Tab, string][]) : []),
    ...(can('import.run') ? ([['import', t('settings.import')]] as [Tab, string][]) : []),
    ['updates', t('settings.updates')],
  ];
  return (
    <div className="max-w-5xl">
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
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
  const save = async () => {
    await set('shop.nameAr', f.nameAr);
    await set('shop.nameEn', f.nameEn);
    await set('shop.address', f.address);
    await set('shop.phone', f.phone);
    await set('shop.receiptFooter', f.footer);
  };
  const logo = (file: File | undefined) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => void set('shop.logoDataUrl', String(r.result));
    r.readAsDataURL(file);
  };
  const lang = settings?.device.language ?? 'ar';
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="card grid grid-cols-2 gap-3">
        <Field label={t('setup.shopNameAr')}><input className="input" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
        <Field label={t('setup.shopNameEn')}><input className="input" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
        <Field label={t('settings.address')} className="col-span-2"><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label={t('settings.phone')}><input className="input num" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('settings.logo')}><input type="file" accept="image/png,image/jpeg" className="text-xs" onChange={(e) => logo(e.target.files?.[0])} /></Field>
        <Field label={t('settings.footer')} className="col-span-2"><input className="input" value={f.footer} onChange={(e) => setF({ ...f, footer: e.target.value })} /></Field>
        <div className="col-span-2 flex justify-end"><button className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button></div>
      </div>
      <div className="space-y-4">
        <div className="card">
          <Field label={t('settings.language')}>
            <select className="input" value={lang} onChange={(e) => void act(async () => { const l = e.target.value as 'ar' | 'en'; await call('settings.setDevice', { language: l }); applyLanguage(l); await refresh(); })}>
              <option value="ar">العربية</option><option value="en">English</option>
            </select>
          </Field>
        </div>
        <div className="card space-y-2">
          <h3 className="font-semibold">{t('settings.changePassword')}</h3>
          <input className="input" type="password" placeholder={t('settings.current')} value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          <input className="input" type="password" placeholder={t('settings.password')} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <button className="btn" onClick={() => void act(async () => { await call('auth.changePassword', pw); setPw({ current: '', next: '' }); }, t('common.saved'))}>{t('common.save')}</button>
        </div>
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
    <div className="card grid grid-cols-2 gap-4">
      <Field label={t('settings.sypUnit')}>
        <select className="input" value={String(s['currency.sypUnit'])} onChange={(e) => void set('currency.sypUnit', e.target.value)}><option value="new">{t('settings.sypNew')}</option><option value="old">{t('settings.sypOld')}</option></select>
      </Field>
      <Field label={t('settings.digits')}>
        <select className="input" value={String(s['currency.digits'])} onChange={(e) => void set('currency.digits', e.target.value)}><option value="latn">{t('settings.latn')}</option><option value="arab">{t('settings.arab')}</option></select>
      </Field>
      <Field label={t('settings.priceStep')}>
        <div className="flex gap-2">
          <input className="input num" defaultValue={stepText(price.stepMinor)} onBlur={(e) => { const v = parseStep(e.target.value); if (v && v > 0) void set('currency.priceRounding', { ...price, stepMinor: v }); }} />
          <select className="input" value={price.mode} onChange={(e) => void set('currency.priceRounding', { ...price, mode: e.target.value })}><option value="nearest">{t('settings.nearest')}</option><option value="up">↑</option></select>
        </div>
      </Field>
      <Field label={t('settings.cashStep')}>
        <div className="flex gap-2">
          <input className="input num" defaultValue={stepText(cash.SYP.stepMinor)} onBlur={(e) => { const v = parseStep(e.target.value); if (v && v > 0) void set('currency.cashRounding', { ...cash, SYP: { ...cash.SYP, stepMinor: v } }); }} />
          <select className="input" value={cash.SYP.direction} onChange={(e) => void set('currency.cashRounding', { ...cash, SYP: { ...cash.SYP, direction: e.target.value } })}>
            <option value="nearest">{t('settings.nearest')}</option><option value="customer">{t('settings.customerFavour')}</option><option value="shop">{t('settings.shopFavour')}</option>
          </select>
        </div>
      </Field>
      <Field label={t('settings.defaultInvoiceCurrency')}>
        <select className="input" value={String(s['currency.defaultInvoiceCurrency'])} onChange={(e) => void set('currency.defaultInvoiceCurrency', e.target.value)}><option value="USD">USD</option><option value="SYP">SYP</option></select>
      </Field>
      <Field label={t('settings.marginThreshold')}><input className="input num" defaultValue={String(Number(s['currency.marginThresholdBps']) / 100)} onBlur={(e) => void set('currency.marginThresholdBps', Math.trunc(Number(e.target.value) * 100))} /></Field>
      <Field label={t('settings.staleHours')}><input className="input num" defaultValue={String(s['currency.rateStaleHours'])} onBlur={(e) => void set('currency.rateStaleHours', Number(e.target.value) || 24)} /></Field>
      <div className="space-y-2 pt-5">
        <Check label={t('settings.confirmRateOnShift')} checked={!!s['currency.confirmRateOnShiftOpen']} onChange={(v) => void set('currency.confirmRateOnShiftOpen', v)} />
        <Check label={t('settings.allowNegative')} checked={!!s['sales.allowNegativeStock']} onChange={(v) => void set('sales.allowNegativeStock', v)} />
      </div>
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
    <div className="card grid grid-cols-2 gap-4">
      <Field label={t('settings.printer')}>
        <select className="input" value={String(d.printerName ?? '')} onChange={(e) => void set({ printerName: e.target.value || null })}><option value="" />{printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}</select>
      </Field>
      <Field label={t('settings.driver')}>
        <select className="input" value={String(d.printerDriver)} onChange={(e) => void set({ printerDriver: e.target.value })}><option value="html">{t('settings.driverHtml')}</option><option value="escpos">{t('settings.driverEscpos')}</option></select>
      </Field>
      <Field label={t('settings.paper')}>
        <select className="input" value={String(d.paperWidthMm)} onChange={(e) => void set({ paperWidthMm: Number(e.target.value) })}><option value="80">80 mm</option><option value="58">58 mm</option></select>
      </Field>
      <Field label={t('settings.copies')}><input className="input num" defaultValue={String(d.receiptCopies)} onBlur={(e) => void set({ receiptCopies: Math.max(1, Number(e.target.value) || 1) })} /></Field>
      <Check label={t('settings.autoPrint')} checked={!!d.autoPrint} onChange={(v) => void set({ autoPrint: v })} />
      <Check label={t('settings.openDrawer')} checked={!!d.openDrawerOnCash} onChange={(v) => void set({ openDrawerOnCash: v })} />
    </div>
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
    <div className="space-y-4">
      <div className="card space-y-3">
        <Field label={t('settings.backupDir')}>
          <div className="flex gap-2"><input className="input num" readOnly value={data?.dir ?? ''} /><button className="btn" onClick={() => void act(async () => { await call('backup.chooseDir'); load(); })}>{t('settings.chooseDir')}</button></div>
        </Field>
        <Field label={t('settings.keep')}><input className="input num w-24" defaultValue={String(settings?.device.backupKeep ?? 14)} onBlur={(e) => void set({ backupKeep: Math.max(1, Number(e.target.value) || 14) })} /></Field>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" onClick={() => void act(async () => { await call('backup.create'); load(); }, t('common.done'))}>{t('settings.backupNow')}</button>
          {can('backup.restore') && <button className="btn" onClick={() => void act(async () => { const f = await call<string | null>('backup.pickFile'); if (f) { await call('backup.verify', { file: f }); setConfirmFile(f); } })}>{t('settings.restore')}</button>}
          <button className="btn" onClick={() => void act(async () => { const r = await call<{ rows: number } | null>('backup.exportAll'); if (r) toast(t('common.done')); })}>{t('settings.exportAll')}</button>
        </div>
      </div>
      <div className="card">
        <h3 className="mb-2 font-semibold">{t('settings.lastBackups')}</h3>
        <table className="tbl"><tbody>{data?.files.map((f) => <tr key={f.file}><td className="num text-xs">{f.file}</td><td>{f.kind}</td><td>{dateTime(f.createdAt, fmt.lang)}</td><td className="num text-end">{Math.ceil(f.sizeBytes / 1024)} KB</td></tr>)}</tbody></table>
      </div>
      {confirmFile && (
        <Dialog title={t('settings.restore')} onClose={() => setConfirmFile(null)} footer={<><button className="btn" onClick={() => setConfirmFile(null)}>{t('common.cancel')}</button><button className="btn btn-danger" onClick={() => void act(async () => { await call('backup.restore', { file: confirmFile }); setConfirmFile(null); await refresh(); }, t('common.done'))}>{t('common.confirm')}</button></>}>
          <p className="text-sm">{t('settings.restoreConfirm')}</p>
          <p className="mt-2 break-all text-xs text-slate-500">{confirmFile}</p>
        </Dialog>
      )}
    </div>
  );
}

function SyncTab() {
  const { t } = useTranslation();
  const { sync, settings, fmt, refresh } = useApp();
  const act = useAction();
  const [apiUrl, setApiUrl] = useState(String(settings?.device.apiUrl ?? 'https://'));
  const [code, setCode] = useState('');
  const [conflicts, setConflicts] = useState<{ id: string; kind: string; entity: string; createdAt: number; resolvedAt: number | null; resolution: string | null; details: unknown }[]>([]);
  const [resolving, setResolving] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const loadConflicts = () => void call<typeof conflicts>('sync.conflicts').then(setConflicts);
  useEffect(loadConflicts, []);
  return (
    <div className="space-y-4">
      <div className="card grid grid-cols-3 items-end gap-3">
        <Field label={t('settings.apiUrl')}><input className="input num" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} /></Field>
        <Field label={t('settings.enrolCode')}><input className="input num" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        <button className="btn btn-primary" onClick={() => void act(async () => { await call('sync.enrol', { apiUrl, code }); await refresh(); }, t('common.done'))}>{t('settings.enrol')}</button>
      </div>
      <div className="card space-y-2 text-sm">
        <div>{t('common.status')}: <b>{sync?.status?.state ?? '—'}</b> · {t('header.pending', { n: sync?.pending ?? 0 })}</div>
        <div>{t('settings.lastSync')}: {dateTime(sync?.status?.lastSuccessAt ?? null, fmt.lang) || '—'}</div>
        {sync?.status?.lastError && <div className="text-red-600">{sync.status.lastError}</div>}
        <button className="btn" onClick={() => void act(async () => { await call('sync.now'); await refresh(); })}>{t('settings.syncNow')}</button>
      </div>
      <div className="card">
        <h3 className="mb-2 font-semibold">{t('settings.conflicts')}</h3>
        <table className="tbl">
          <tbody>
            {conflicts.map((c) => (
              <tr key={c.id}>
                <td>{dateTime(c.createdAt, fmt.lang)}</td><td>{c.kind}</td><td>{c.entity}</td>
                <td className="max-w-80 truncate text-xs">{JSON.stringify(c.details)}</td>
                <td className="text-end">
                  {c.resolvedAt ? (
                    <span className="text-xs text-emerald-700">{t('settings.resolved')}{c.resolution ? `: ${c.resolution}` : ''}</span>
                  ) : (
                    <button className="btn" onClick={() => setResolving(c.id)}>{t('settings.resolve')}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {resolving && (
          <Dialog title={t('settings.resolve')} onClose={() => setResolving(null)} footer={<button className="btn btn-primary" disabled={!note.trim()} onClick={() => void act(async () => { await call('sync.resolveConflict', { id: resolving, resolution: note.trim() }); setResolving(null); setNote(''); loadConflicts(); }, t('common.saved'))}>{t('common.save')}</button>}>
            <Field label={t('settings.resolution')}><input className="input" autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </Dialog>
        )}
      </div>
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
    <div className="card space-y-2">
      <button className="btn btn-primary" onClick={() => setEdit({ active: true, roleId: roles.find((r) => r.key === 'cashier')?.id })}>{t('settings.newUser')}</button>
      <table className="tbl"><tbody>{users.map((u) => <tr key={u.id} onDoubleClick={() => setEdit(u)} className="hover:bg-slate-50"><td>{u.username}</td><td>{u.displayName}</td><td>{roleName(u.roleId)}</td><td>{u.active ? '' : t('common.inactive')}</td><td className="text-end"><button className="btn" onClick={() => setEdit(u)}>{t('common.edit')}</button></td></tr>)}</tbody></table>
      {edit && (
        <Dialog title={edit.username ?? t('settings.newUser')} onClose={() => setEdit(null)} footer={<button className="btn btn-primary" onClick={() => void act(async () => { await call('users.save', { id: edit.id ?? null, username: edit.username, displayName: edit.displayName, roleId: edit.roleId, active: edit.active ?? true, password: edit.password || undefined, pin: edit.pin || undefined }); setEdit(null); load(); }, t('common.saved'))}>{t('common.save')}</button>}>
          <div className="space-y-2">
            <Field label={t('settings.username')}><input className="input" value={edit.username ?? ''} onChange={(e) => setEdit({ ...edit, username: e.target.value })} /></Field>
            <Field label={t('settings.displayName')}><input className="input" value={edit.displayName ?? ''} onChange={(e) => setEdit({ ...edit, displayName: e.target.value })} /></Field>
            <Field label={t('settings.role')}><select className="input" value={edit.roleId ?? ''} onChange={(e) => setEdit({ ...edit, roleId: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{fmt.lang === 'en' ? r.nameEn : r.nameAr}</option>)}</select></Field>
            <Field label={t('settings.password')}><input className="input" type="password" value={edit.password ?? ''} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></Field>
            <Field label={t('settings.pin')}><input className="input" type="password" inputMode="numeric" value={edit.pin ?? ''} onChange={(e) => setEdit({ ...edit, pin: e.target.value })} /></Field>
            <Check label={t('common.active')} checked={edit.active ?? true} onChange={(v) => setEdit({ ...edit, active: v })} />
          </div>
        </Dialog>
      )}
    </div>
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
    <div className="card space-y-2">
      <button className="btn btn-primary" onClick={() => setEdit({ key: '', nameAr: '', nameEn: '', permissions: ['sale.create'], maxDiscountBps: 0 })}>{t('settings.newRole')}</button>
      <table className="tbl"><tbody>{roles.map((r) => <tr key={r.id}><td>{fmt.lang === 'en' ? r.nameEn : r.nameAr}</td><td className="text-xs text-slate-500">{r.permissions.length}</td><td className="text-end">{r.key !== 'owner' && <button className="btn" onClick={() => setEdit(r)}>{t('common.edit')}</button>}</td></tr>)}</tbody></table>
      {edit && (
        <Dialog title={edit.nameAr || t('settings.newRole')} onClose={() => setEdit(null)} wide footer={<button className="btn btn-primary" onClick={() => void act(async () => { await call('roles.save', { id: edit.id ?? null, key: edit.key || `custom_${Date.now()}`, nameAr: edit.nameAr, nameEn: edit.nameEn || edit.nameAr, permissions: edit.permissions, maxDiscountBps: edit.maxDiscountBps ?? 0 }); setEdit(null); load(); }, t('common.saved'))}>{t('common.save')}</button>}>
          <div className="mb-3 grid grid-cols-3 gap-2">
            <Field label={t('common.nameAr')}><input className="input" value={edit.nameAr ?? ''} onChange={(e) => setEdit({ ...edit, nameAr: e.target.value })} /></Field>
            <Field label={t('common.nameEn')}><input className="input" value={edit.nameEn ?? ''} onChange={(e) => setEdit({ ...edit, nameEn: e.target.value })} /></Field>
            <Field label={t('settings.maxDiscount')}><input className="input num" value={String((edit.maxDiscountBps ?? 0) / 100)} onChange={(e) => setEdit({ ...edit, maxDiscountBps: Math.max(0, Math.min(10_000, Math.trunc(Number(e.target.value) * 100) || 0)) })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {perms.map((p) => (
              <Check key={p} label={t(`permissions.${p}`)} checked={!!edit.permissions?.includes(p)} onChange={(v) => setEdit({ ...edit, permissions: v ? [...(edit.permissions ?? []), p] : (edit.permissions ?? []).filter((x) => x !== p) })} />
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}

const ITEM_FIELDS = ['code', 'nameAr', 'nameEn', 'barcode', 'unit', 'category', 'cost', 'price', 'currency', 'quantity', 'minQty'];
const PARTY_FIELDS = ['code', 'nameAr', 'nameEn', 'phone', 'address', 'balanceUsd', 'balanceSyp', 'creditLimitUsd'];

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
    <div className="space-y-3">
      <div className="card flex flex-wrap items-end gap-3">
        <button className="btn" onClick={() => void act(async () => { const f = await call<typeof file>('import.pickFile'); if (f) { setFile(f); setSheet(f.sheets[0]?.name ?? ''); setReport(null); } })}>{t('settings.chooseFile')}</button>
        {file && <span className="text-sm">{file.name}</span>}
        <Field label={t('settings.target')}><select className="input" value={target} onChange={(e) => setTarget(e.target.value as typeof target)}><option value="items">{t('settings.items')}</option><option value="customers">{t('settings.customers')}</option><option value="suppliers">{t('settings.suppliers')}</option></select></Field>
        {file && <Field label={t('settings.sheet')}><select className="input" value={sheet} onChange={(e) => setSheet(e.target.value)}>{file.sheets.map((s) => <option key={s.name}>{s.name}</option>)}</select></Field>}
        <Field label={t('common.currency')}><select className="input" value={opts.defaultCurrency} onChange={(e) => setOpts({ ...opts, defaultCurrency: e.target.value as 'USD' | 'SYP' })}><option value="USD">USD</option><option value="SYP">SYP</option></select></Field>
        <Field label={t('settings.fileSypUnit')}><select className="input" value={opts.sypUnit} onChange={(e) => setOpts({ ...opts, sypUnit: e.target.value as 'new' | 'old' })}><option value="new">{t('settings.sypNew')}</option><option value="old">{t('settings.sypOld')}</option></select></Field>
        <Check label={t('settings.updateExisting')} checked={opts.updateExisting} onChange={(v) => setOpts({ ...opts, updateExisting: v })} />
      </div>
      {current && (
        <div className="card">
          <h3 className="mb-2 font-semibold">{t('settings.mapping')} · {t('settings.rows')}: {current.rowCount}</h3>
          <div className="grid grid-cols-4 gap-2">
            {fields.map((f) => (
              <Field key={f} label={f}>
                <select className="input" value={mapping[f] ?? ''} onChange={(e) => { const m = { ...mapping }; if (e.target.value === '') delete m[f]; else m[f] = Number(e.target.value); setMapping(m); }}>
                  <option value="">{t('settings.ignore')}</option>
                  {current.headers.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button className="btn" onClick={() => void act(async () => setReport(await call<NonNullable<typeof report>>('import.dryRun', { file: file?.file, options: options() })))}>{t('settings.dryRun')}</button>
            <button className="btn btn-primary" disabled={!report || report.summary.error === report.rows.length} onClick={() => void act(async () => { setProgress('…'); const r = await call<NonNullable<typeof report>>('import.run', { file: file?.file, options: options() }); setReport(r); setProgress(null); toast(t('common.done')); })}>{t('settings.runImport')}</button>
            {progress && <span className="text-sm text-slate-500">{progress}</span>}
          </div>
        </div>
      )}
      {report && (
        <div className="card">
          <div className="mb-2 flex gap-4 text-sm">{(['create', 'update', 'skip', 'error'] as const).map((k) => <span key={k}>{t(`settings.${k}`)}: <b>{report.summary[k] ?? 0}</b></span>)}</div>
          <div className="max-h-80 overflow-auto">
            <table className="tbl"><tbody>{report.rows.filter((r) => r.errors.length).map((r) => <tr key={r.row}><td className="num">{r.row}</td><td>{r.code}</td><td>{t(`settings.${r.action}`)}</td><td>{r.errors.map((e) => t(e)).join('، ')}</td></tr>)}</tbody></table>
          </div>
        </div>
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
    <div className="card space-y-3">
      <div>{t('app.version')}: <b className="num">{info?.version}</b></div>
      <div className="text-sm text-slate-600">{state.kind === 'ready' ? t('settings.updateReady', { version: state.version }) : state.kind === 'downloading' ? `${state.percent ?? 0}%` : state.kind === 'error' ? state.message : state.kind}</div>
      <div className="flex gap-2">
        <button className="btn" onClick={() => void act(async () => setState(await call('update.check')))}>{t('settings.checkUpdates')}</button>
        <button className="btn btn-primary" disabled={state.kind !== 'ready'} onClick={() => void act(async () => { const r = await call<{ ok: boolean; reason?: string }>('update.install'); if (!r.ok && r.reason) throw new Error(t(r.reason)); })}>{t('settings.installUpdate')}</button>
        <button className="btn" onClick={() => void act(async () => { const r = await call<{ ok: boolean; reason?: string }>('update.fromFile'); if (!r.ok && r.reason && r.reason !== 'cancelled') throw new Error(t(r.reason)); })}>{t('settings.fromUsb')}</button>
      </div>
    </div>
  );
}
