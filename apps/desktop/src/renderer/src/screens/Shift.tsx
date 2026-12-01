import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { dateTime, money, parseAmount, rate as fmtRate } from '../lib/format';
import { Check, Dialog, Field, useAction, useToast, useWithApproval } from '../components/ui';

interface Report {
  shift: { id: string; openedAt: number; closedAt: number | null; status: string };
  cash: Record<'USD' | 'SYP', { opening: number; movement: number; expected: number; counted: number | null; variance: number | null }>;
  documents: { type: string; count: number; totalUsd: number }[];
  salesUsd: number;
  returnsUsd: number;
  creditSalesUsd: number;
  discountsUsd: number;
}

export function ShiftScreen() {
  const { t } = useTranslation();
  const { shift, rate, fmt, settings, refresh } = useApp();
  const act = useAction();
  const toast = useToast();
  const withApproval = useWithApproval();
  const [usd, setUsd] = useState('0');
  const [syp, setSyp] = useState('0');
  const [confirmRate, setConfirmRate] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [history, setHistory] = useState<{ id: string; openedAt: number; closedAt: number | null; status: string }[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    void call<typeof history>('shifts.list').then(setHistory);
    if (shift) void call<Report>('shifts.report', {}).then(setReport);
    else setReport(null);
  }, [shift]);

  const counts = () => {
    const u = parseAmount(usd, 'USD', fmt);
    const s = parseAmount(syp, 'SYP', fmt);
    if (!u || !s) throw new Error(t('errors.invalid_input', { detail: '' }));
    return { USD: u.minor, SYP: s.minor };
  };

  const open = () => act(async () => {
    await call('shifts.open', { counts: counts(), confirmedRateE4: confirmRate ? rate?.rateE4 : null });
    await refresh();
  }, t('common.done'));

  const close = () => act(async () => {
    const r = await withApproval((tok) => call<{ report: Report; backupError: string | null }>('shifts.close', { counts: counts(), approvalToken: tok.approvalToken ?? null }));
    setReport(r.report);
    if (r.backupError) toast(t('shift.backupFailed', { error: r.backupError }), 'error');
    await refresh();
  }, t('common.done'));

  const needConfirm = !!settings?.shop['currency.confirmRateOnShiftOpen'];

  return (
    <div className="grid max-w-5xl grid-cols-2 gap-4">
      <div className="card space-y-3">
        <h2 className="font-bold">{shift ? t('shift.close') : t('shift.open')}</h2>
        <Field label={t('shift.countUsd')}><input className="input num" value={usd} onFocus={(e) => e.target.select()} onChange={(e) => setUsd(e.target.value)} /></Field>
        <Field label={t('shift.countSyp')}><input className="input num" value={syp} onFocus={(e) => e.target.select()} onChange={(e) => setSyp(e.target.value)} /></Field>
        {!shift && needConfirm && rate && <Check label={t('shift.confirmRate', { rate: fmtRate(rate.rateE4, fmt) })} checked={confirmRate} onChange={setConfirmRate} />}
        <div className="flex gap-2">
          {shift ? <button className="btn btn-danger" onClick={() => void close()}>{t('shift.close')}</button> : <button className="btn btn-primary" disabled={needConfirm && !confirmRate} onClick={() => void open()}>{t('shift.open')}</button>}
          <button className="btn" onClick={() => setDrawer(true)}>{t('shift.drawer')}</button>
        </div>
      </div>

      {report && (
        <div className="card space-y-3">
          <h2 className="font-bold">{report.shift.status === 'open' ? t('shift.xReport') : t('shift.zReport')}</h2>
          <div className="text-xs text-slate-500">{t('shift.openedAt')} {dateTime(report.shift.openedAt, fmt.lang)}{report.shift.closedAt ? ` — ${t('shift.closedAt')} ${dateTime(report.shift.closedAt, fmt.lang)}` : ''}</div>
          <table className="tbl">
            <thead><tr><th /><th className="text-end">{t('shift.opening')}</th><th className="text-end">{t('shift.movement')}</th><th className="text-end">{t('shift.expected')}</th><th className="text-end">{t('shift.counted')}</th><th className="text-end">{t('shift.variance')}</th></tr></thead>
            <tbody>
              {(['USD', 'SYP'] as const).map((c) => {
                const r = report.cash[c];
                const m = (v: number | null) => (v === null ? '' : money({ currency: c, minor: v }, fmt));
                return (
                  <tr key={c}>
                    <td className="font-semibold">{c}</td>
                    <td className="num text-end">{m(r.opening)}</td><td className="num text-end">{m(r.movement)}</td><td className="num text-end">{m(r.expected)}</td><td className="num text-end">{m(r.counted)}</td>
                    <td className={`num text-end ${r.variance ? 'font-bold text-red-700' : ''}`}>{m(r.variance)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="grid grid-cols-2 gap-1 text-sm">
            <span>{t('shift.sales')}</span><b className="num text-end">{money({ currency: 'USD', minor: report.salesUsd }, fmt)}</b>
            <span>{t('shift.returns')}</span><b className="num text-end">{money({ currency: 'USD', minor: report.returnsUsd }, fmt)}</b>
            <span>{t('shift.creditSales')}</span><b className="num text-end">{money({ currency: 'USD', minor: report.creditSalesUsd }, fmt)}</b>
            <span>{t('shift.discounts')}</span><b className="num text-end">{money({ currency: 'USD', minor: report.discountsUsd }, fmt)}</b>
          </div>
          <table className="tbl"><tbody>{report.documents.map((d) => <tr key={d.type}><td>{t(`documents.types.${d.type}`)}</td><td className="num text-end">{d.count}</td><td className="num text-end">{money({ currency: 'USD', minor: d.totalUsd }, fmt)}</td></tr>)}</tbody></table>
          <button className="btn" onClick={() => window.print()}>{t('common.print')}</button>
        </div>
      )}

      <div className="card col-span-2">
        <h2 className="mb-2 font-bold">{t('shift.history')}</h2>
        <table className="tbl">
          <tbody>
            {history.map((h) => (
              <tr key={h.id}>
                <td>{dateTime(h.openedAt, fmt.lang)}</td><td>{dateTime(h.closedAt, fmt.lang)}</td><td>{h.status}</td>
                <td className="text-end"><button className="btn" onClick={() => void call<Report>('shifts.report', { id: h.id }).then(setReport)}>{t('shift.zReport')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {drawer && (
        <Dialog title={t('shift.drawer')} onClose={() => setDrawer(false)} footer={<button className="btn btn-primary" onClick={() => void act(async () => { await withApproval((tok) => call('drawer.open', { reason, approvalToken: tok.approvalToken ?? null })); setDrawer(false); })}>{t('common.confirm')}</button>}>
          <Field label={t('shift.drawerReason')}><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Dialog>
      )}
    </div>
  );
}
