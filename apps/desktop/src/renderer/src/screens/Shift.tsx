import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { dateTime, money, parseAmount, rate as fmtRate } from '../lib/format';
import { Badge, Check, Dialog, Empty, Field, MoneyInput, Section, Stat, useAction, useToast, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';

interface Report {
  shift: { id: string; openedAt: number; closedAt: number | null; status: string };
  /** movement and expected are null while a cashier's shift is open: they count first (T83). */
  cash: Record<'USD' | 'SYP', { opening: number; movement: number | null; expected: number | null; counted: number | null; variance: number | null }>;
  blind: boolean;
  documents: { type: string; count: number; totalUsd: number }[];
  salesUsd: number;
  returnsUsd: number;
  creditSalesUsd: number;
  discountsUsd: number;
}

type Counted = Record<'USD' | 'SYP', { expected: number; counted: number; variance: number }>;

export function ShiftScreen() {
  const { t } = useTranslation();
  const { shift, rate, fmt, settings, refresh, can } = useApp();
  const act = useAction();
  const toast = useToast();
  const withApproval = useWithApproval();
  // Opening often starts from an empty drawer. Closing starts from empty boxes: a zero must be typed (T83).
  const [usd, setUsd] = useState(shift ? '' : '0');
  const [syp, setSyp] = useState(shift ? '' : '0');
  const usdRef = useRef<HTMLInputElement>(null);
  const sypRef = useRef<HTMLInputElement>(null);
  const [counted, setCounted] = useState<Counted | 'unknown' | null>(null);
  const [confirmRate, setConfirmRate] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [history, setHistory] = useState<{ id: string; openedAt: number; closedAt: number | null; status: string }[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    void call<typeof history>('shifts.list').then(setHistory);
    if (shift) void call<Report>('shifts.report', {}).then(setReport);
  }, [shift]);
  const isOpen = !!shift;
  const wasOpen = useRef(isOpen);
  useEffect(() => {
    if (wasOpen.current === isOpen) return;
    wasOpen.current = isOpen;
    setUsd(isOpen ? '' : '0');
    setSyp(isOpen ? '' : '0');
  }, [isOpen]);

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

  const bothCounted = usd.trim() !== '' && syp.trim() !== '';
  /** First the count against what the drawer should hold; closing is the second step, in the window that shows it. */
  const check = () => act(async () => {
    if (!bothCounted) return (usd.trim() === '' ? usdRef : sypRef).current?.focus();
    const c = counts();
    // Someone who needs an approval to close does not see the difference first; the approval comes on closing.
    setCounted(can('shift.manage') ? await call<Counted>('shifts.checkCounts', { counts: c }) : 'unknown');
  });

  const close = () => act(async () => {
    const r = await withApproval((tok) => call<{ report: Report; backupError: string | null; printError: string | null }>('shifts.close', { counts: counts(), approvalToken: tok.approvalToken ?? null }));
    setCounted(null);
    setReport({ ...r.report, blind: false });
    if (r.backupError) toast(t('shift.backupFailed', { error: r.backupError }), 'error');
    if (r.printError) toast(t('shift.printFailed', { error: t(r.printError, { defaultValue: r.printError }) }), 'error');
    await refresh();
  }, t('common.done'));

  /** X report (open shift) or Z report (closed shift) on the receipt printer. */
  const printReport = (id: string) => act(() => call('print.shiftReport', { id }), t('shift.printed'));

  const needConfirm = !!settings?.shop['currency.confirmRateOnShiftOpen'];
  const usdM = (v: number) => money({ currency: 'USD', minor: v }, fmt);

  const countFields = (
    <div className="grid grid-cols-2 gap-3">
      <Field label={t('shift.countUsd')}><MoneyInput key={`u${isOpen}`} ref={usdRef} size="lg" currency="USD" autoFocus value={usd} onFocus={(e) => e.target.select()} onChange={setUsd} onKeyDown={(e) => e.key === 'Enter' && sypRef.current?.focus()} /></Field>
      <Field label={t('shift.countSyp')}><MoneyInput key={`s${isOpen}`} ref={sypRef} size="lg" currency="SYP" value={syp} onFocus={(e) => e.target.select()} onChange={setSyp} onKeyDown={(e) => e.key === 'Enter' && void (shift ? check() : !(needConfirm && !confirmRate) && open())} /></Field>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {shift ? (
        <div className="flex items-center gap-4 rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-4">
          <span className="grid size-11 place-items-center rounded-xl bg-emerald-600 text-white"><Icon name="clock" className="size-5" /></span>
          <div className="flex-1">
            <div className="text-[16px] font-bold text-emerald-900">{t('shift.current')}</div>
            <div className="text-[13px] text-emerald-800/80">{t('shift.openedAt')} {dateTime(shift.openedAt, fmt.lang)}</div>
          </div>
          <button className="btn" onClick={() => setDrawer(true)}><Icon name="drawer" />{t('shift.drawer')}</button>
          <button className="btn" onClick={() => void printReport(shift.id)}><Icon name="printer" />{t('shift.xReport')}</button>
        </div>
      ) : null}

      {report && (
        <>
          {report.shift.status !== 'open' && (
            <div className="flex items-center gap-3">
              <h2 className="text-[16px] font-bold">{t('shift.zReport')}</h2>
              <span className="text-[13px] text-ink-500">{dateTime(report.shift.openedAt, fmt.lang)} — {dateTime(report.shift.closedAt, fmt.lang)}</span>
              <button className="btn btn-sm ms-auto" onClick={() => void printReport(report.shift.id)}><Icon name="printer" />{t('common.print')}</button>
              <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setReport(null)} aria-label={t('common.close')}><Icon name="x" /></button>
            </div>
          )}
          <div className="grid grid-cols-4 gap-3">
            <Stat icon="cart" label={t('shift.sales')} value={usdM(report.salesUsd)} tone="brand" />
            <Stat icon="undo" label={t('shift.returns')} value={usdM(report.returnsUsd)} />
            <Stat icon="users" label={t('shift.creditSales')} value={usdM(report.creditSalesUsd)} />
            <Stat icon="percent" label={t('shift.discounts')} value={usdM(report.discountsUsd)} />
          </div>
        </>
      )}

      <div className="grid grid-cols-5 gap-5">
        {report && (
          <Section flush title={t('shift.cash')} icon="banknote" className="col-span-3">
            <table className="tbl">
              <thead><tr><th /><th className="text-end">{t('shift.opening')}</th><th className="text-end">{t('shift.movement')}</th><th className="text-end">{t('shift.expected')}</th><th className="text-end">{t('shift.counted')}</th><th className="text-end">{t('shift.variance')}</th></tr></thead>
              <tbody>
                {(['USD', 'SYP'] as const).map((c) => {
                  const r = report.cash[c];
                  const m = (v: number | null) => (v === null ? '—' : money({ currency: c, minor: v }, fmt));
                  return (
                    <tr key={c}>
                      <td><Badge tone="neutral">{c === 'USD' ? t('common.usd') : t('common.syp')}</Badge></td>
                      <td className="num text-end text-ink-600">{m(r.opening)}</td>
                      <td className="num text-end text-ink-600">{m(r.movement)}</td>
                      <td className="num text-end font-bold">{m(r.expected)}</td>
                      <td className="num text-end">{m(r.counted)}</td>
                      <td className={`num text-end font-bold ${r.variance ? (r.variance < 0 ? 'text-red-700' : 'text-amber-700') : 'text-ink-400'}`}>{m(r.variance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {report.blind && <div className="border-t border-ink-100 px-5 py-3 text-[13px] text-ink-500">{t('shift.blindHint')}</div>}
            {report.documents.length > 0 && (
              <>
                <div className="border-t border-ink-100 px-5 pt-4 pb-2 text-xs font-semibold text-ink-500">{t('shift.documents')}</div>
                <table className="tbl"><tbody>{report.documents.map((d) => <tr key={d.type}><td>{t(`documents.types.${d.type}`)}</td><td className="num text-end text-ink-500">{d.count}</td><td className="num text-end font-semibold">{usdM(d.totalUsd)}</td></tr>)}</tbody></table>
              </>
            )}
          </Section>
        )}

        <Section
          className={report ? 'col-span-2' : 'col-span-3'}
          icon={shift ? 'lock' : 'clock'}
          title={shift ? t('shift.close') : t('shift.openTitle')}
          sub={shift ? t('shift.closeHint') : t('shift.openHint')}
        >
          <div className="space-y-4">
            {countFields}
            {!shift && needConfirm && rate && <Check label={t('shift.confirmRate', { rate: fmtRate(rate.rateE4, fmt) })} checked={confirmRate} onChange={setConfirmRate} />}
            {shift ? (
              <>
                <button className="btn btn-danger btn-lg w-full" disabled={!bothCounted} onClick={() => void check()}><Icon name="lock" />{t('shift.close')}</button>
                {!bothCounted && <p className="hint text-center">{t('shift.countBoth')}</p>}
              </>
            ) : (
              <button className="btn btn-primary btn-lg w-full" disabled={needConfirm && !confirmRate} onClick={() => void open()}><Icon name="clock" />{t('shift.open')}</button>
            )}
          </div>
        </Section>

        {!report && (
          <Section className="col-span-2" icon="exchange" title={t('rates.current')}>
            <div className="num text-start text-[34px] font-bold">{rate ? fmtRate(rate.rateE4, fmt) : '—'}</div>
            <div className="text-[13px] text-ink-500">{t('shift.rateHint')}</div>
          </Section>
        )}
      </div>

      <Section flush title={t('shift.history')} icon="calendar">
        {history.length === 0 ? <Empty icon="calendar" text={t('common.none')} /> : (
          <table className="tbl">
            <thead><tr><th>{t('shift.openedAt')}</th><th>{t('shift.closedAt')}</th><th>{t('common.status')}</th><th /></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{dateTime(h.openedAt, fmt.lang)}</td>
                  <td className="text-ink-500">{dateTime(h.closedAt, fmt.lang) || '—'}</td>
                  <td>{h.status === 'open' ? <Badge tone="green" dot>{t('shift.statusOpen')}</Badge> : <Badge>{t('shift.statusClosed')}</Badge>}</td>
                  <td className="text-end"><button className="btn btn-sm" onClick={() => void call<Report>('shifts.report', { id: h.id }).then(setReport)}><Icon name="file" />{h.status === 'open' ? t('shift.xReport') : t('shift.zReport')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {counted && (
        <Dialog
          title={t('shift.closeConfirm')}
          icon="lock"
          size="md"
          onClose={() => setCounted(null)}
          footer={<><button className="btn" autoFocus onClick={() => setCounted(null)}>{t('shift.countAgain')}</button><button className="btn btn-danger min-w-36" onClick={() => void close()}><Icon name="lock" />{t('shift.close')}</button></>}
        >
          {counted === 'unknown' ? <p className="text-[14px] text-ink-700">{t('shift.closeNoDiff')}</p> : (
            <>
              <div className="card-flush" data-testid="shift-check">
                <table className="tbl">
                  <thead><tr><th /><th className="text-end">{t('shift.counted')}</th><th className="text-end">{t('shift.expected')}</th><th className="text-end">{t('shift.variance')}</th></tr></thead>
                  <tbody>
                    {(['USD', 'SYP'] as const).map((c) => {
                      const r = counted[c];
                      const m = (v: number) => money({ currency: c, minor: v }, fmt);
                      return (
                        <tr key={c}>
                          <td><Badge>{c === 'USD' ? t('common.usd') : t('common.syp')}</Badge></td>
                          <td className="num text-end font-semibold">{m(r.counted)}</td>
                          <td className="num text-end text-ink-600">{m(r.expected)}</td>
                          <td className={`num text-end font-bold ${r.variance === 0 ? 'text-emerald-700' : r.variance < 0 ? 'text-red-700' : 'text-amber-700'}`}>{r.variance > 0 ? '+' : ''}{m(r.variance)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-[13.5px] text-ink-700">{counted.USD.variance === 0 && counted.SYP.variance === 0 ? t('shift.matches') : t('shift.differs')}</p>
            </>
          )}
        </Dialog>
      )}

      {drawer && (
        <Dialog title={t('shift.drawer')} icon="drawer" onClose={() => setDrawer(false)} footer={<><button className="btn" onClick={() => setDrawer(false)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => void act(async () => { await withApproval((tok) => call('drawer.open', { reason, approvalToken: tok.approvalToken ?? null })); setDrawer(false); })}>{t('common.confirm')}</button></>}>
          <Field label={t('shift.drawerReason')}><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Dialog>
      )}
    </div>
  );
}
