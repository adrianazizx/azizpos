import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseDecimal, parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { bps, dateTime, money, rate as fmtRate, unitPrice } from '../lib/format';
import { Dialog, Field, useAction, useWithApproval } from '../components/ui';

interface Preview {
  change: { oldRateE4: number; newRateE4: number; changeBps: number };
  impact: { rows: Record<string, unknown>[] } | null;
  unrealisedGainUsd: number | null;
}

export function Rates() {
  const { t } = useTranslation();
  const { rate, fmt, refresh } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [history, setHistory] = useState<{ id: string; rateE4: number; effectiveAt: number; note: string | null }[]>([]);
  const load = () => void call<typeof history>('rates.history').then(setHistory);
  useEffect(load, []);

  // The rate is typed in the unit the shop uses (old pounds: 11500, new pounds: 115).
  // Old pounds per USD read with 2 decimals is exactly the stored integer (new pounds x 10,000).
  const parsed = () => {
    if (fmt.sypUnit === 'new') return parseRate(value);
    const v = parseDecimal(value, 2);
    return v === null || v <= 0n ? null : Number(v);
  };

  const ask = () => act(async () => {
    const r = parsed();
    if (!r) throw new Error(t('errors.invalid_rate'));
    setPreview(await call<Preview>('rates.preview', { rateE4: r }));
  });

  const confirm = () => act(async () => {
    const r = parsed();
    if (!r) return;
    await withApproval((tok) => call('rates.set', { rateE4: r, note: note || null, approvalToken: tok.approvalToken ?? null }));
    setPreview(null);
    setValue('');
    setNote('');
    load();
    await refresh();
  }, t('common.saved'));

  const flagged = (preview?.impact?.rows ?? []).filter((r) => r.flagged);
  return (
    <div className="grid max-w-4xl grid-cols-2 gap-4">
      <div className="card space-y-3">
        <div className="text-sm text-slate-500">{t('rates.current')}</div>
        <div className="num text-4xl font-bold">{rate ? fmtRate(rate.rateE4, fmt) : '—'}</div>
        <Field label={t('rates.newRate')}><input className="input num text-lg" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void ask()} /></Field>
        <Field label={t('rates.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn btn-primary" onClick={() => void ask()}>{t('rates.set')}</button>
      </div>
      <div className="card">
        <h2 className="mb-2 font-bold">{t('rates.history')}</h2>
        <div className="max-h-[60vh] overflow-auto">
          <table className="tbl"><tbody>{history.map((h) => <tr key={h.id}><td>{dateTime(h.effectiveAt, fmt.lang)}</td><td className="num text-end font-semibold">{fmtRate(h.rateE4, fmt)}</td><td className="text-slate-500">{h.note}</td></tr>)}</tbody></table>
        </div>
      </div>
      <Reprice />
      {preview && (
        <Dialog title={t('rates.confirmTitle')} onClose={() => setPreview(null)} wide footer={<><button className="btn" onClick={() => setPreview(null)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => void confirm()}>{t('common.confirm')}</button></>}>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div><div className="text-xs text-slate-500">{t('rates.old')}</div><div className="num text-2xl font-bold">{fmtRate(preview.change.oldRateE4, fmt)}</div></div>
            <div><div className="text-xs text-slate-500">{t('rates.new')}</div><div className="num text-2xl font-bold text-emerald-700">{fmtRate(preview.change.newRateE4, fmt)}</div></div>
            <div><div className="text-xs text-slate-500">{t('rates.change')}</div><div className={`num text-2xl font-bold ${preview.change.changeBps > 0 ? 'text-red-700' : 'text-emerald-700'}`}>{bps(preview.change.changeBps)}</div></div>
          </div>
          <h3 className="mt-4 font-semibold">{t('rates.impact')}</h3>
          {preview.unrealisedGainUsd !== null && <p className="text-sm">{t('rates.unrealised')}: <b className="num">{money({ currency: 'USD', minor: preview.unrealisedGainUsd }, fmt)}</b></p>}
          {preview.impact && <p className="text-sm">{t('rates.flagged')}: <b>{flagged.length}</b> / {preview.impact.rows.length}</p>}
          {flagged.length > 0 && (
            <table className="tbl mt-2"><tbody>{flagged.slice(0, 30).map((r, i) => <tr key={i}><td>{String(r.code)}</td><td>{String(r.label)}</td><td className="num text-end">{bps(Number(r.marginNewBps ?? 0))}</td></tr>)}</tbody></table>
          )}
        </Dialog>
      )}
    </div>
  );
}

/** Bulk update of SYP-priced items after a rate change, with a preview (spec §5). */
function Reprice() {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [levels, setLevels] = useState<{ id: string; nameAr: string; nameEn: string }[]>([]);
  const [level, setLevel] = useState(String(settings?.shop['sales.defaultPriceLevelId'] ?? ''));
  const [mode, setMode] = useState<'percent' | 'margin'>('percent');
  const [value, setValue] = useState('');
  const [rows, setRows] = useState<{ priceId: string; code: string; nameAr: string; oldE4: number; newE4: number }[] | null>(null);
  useEffect(() => void call<typeof levels>('priceLevels.list').then(setLevels), []);
  if (!can('price.edit')) return null;
  const input = () => {
    const v = parseDecimal(value, 2);
    if (v === null) throw new Error(t('errors.invalid_input', { detail: value }));
    return { priceLevelId: level, mode, bps: Number(v) };
  };
  return (
    <div className="card col-span-2 space-y-3">
      <h2 className="font-bold">{t('rates.reprice')}</h2>
      <div className="grid grid-cols-4 items-end gap-3">
        <Field label={t('rates.level')}>
          <select className="input" value={level} onChange={(e) => setLevel(e.target.value)}>{levels.map((l) => <option key={l.id} value={l.id}>{fmt.lang === 'en' ? l.nameEn : l.nameAr}</option>)}</select>
        </Field>
        <Field label={t('common.type')}>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as 'percent' | 'margin')}><option value="percent">{t('rates.byPercent')}</option><option value="margin">{t('rates.toMargin')}</option></select>
        </Field>
        <Field label={t('rates.value')}><input className="input num" value={value} onChange={(e) => setValue(e.target.value)} placeholder={mode === 'percent' ? '8.7' : '25'} /></Field>
        <div className="flex gap-2">
          <button className="btn" onClick={() => void act(async () => setRows(await call<NonNullable<typeof rows>>('reprice.preview', input())))}>{t('rates.preview')}</button>
          <button
            className="btn btn-primary"
            disabled={!rows || rows.length === 0}
            onClick={() =>
              void act(async () => {
                const n = await withApproval((tok) => call<number>('reprice.apply', { input: input(), approvalToken: tok.approvalToken ?? null }));
                setRows(null);
                return n;
              }, t('common.saved'))
            }
          >
            {t('rates.apply')}
          </button>
        </div>
      </div>
      {rows && rows.length === 0 && <p className="text-sm text-slate-500">{t('rates.noChanges')}</p>}
      {rows && rows.length > 0 && (
        <div className="max-h-80 overflow-auto">
          <table className="tbl">
            <thead><tr><th>{t('common.code')}</th><th>{t('common.name')}</th><th className="text-end">{t('rates.oldPrice')}</th><th className="text-end">{t('rates.newPrice')}</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.priceId}><td className="num">{r.code}</td><td>{r.nameAr}</td><td className="num text-end">{unitPrice('SYP', r.oldE4, fmt)}</td><td className="num text-end font-semibold">{unitPrice('SYP', r.newE4, fmt)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
