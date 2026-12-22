import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseDecimal, parseRate } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { bps, dateTime, money, rate as fmtRate, unitPrice } from '../lib/format';
import { Badge, Callout, Dialog, Empty, Field, Section, Segmented, Stat, useAction, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';

interface Preview {
  change: { oldRateE4: number; newRateE4: number; changeBps: number };
  impact: { rows: Record<string, unknown>[] } | null;
  unrealisedGainUsd: number | null;
}

export function Rates() {
  const { t } = useTranslation();
  const { rate, fmt, refresh, can } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [history, setHistory] = useState<{ id: string; rateE4: number; effectiveAt: number; note: string | null }[]>([]);
  const load = () => void call<typeof history>('rates.history').then(setHistory);
  useEffect(load, []);
  /** After a change: how many items are priced in pounds, and by how much their prices would follow the dollar. */
  const [offer, setOffer] = useState<{ n: number; bps: number } | null>(null);
  const repriceRef = useRef<HTMLDivElement>(null);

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
    const inPounds = preview?.impact?.rows.length ?? 0;
    if (inPounds > 0 && preview && preview.change.changeBps !== 0 && can('price.edit')) {
      setOffer({ n: inPounds, bps: preview.change.changeBps });
      setTimeout(() => repriceRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
    } else setOffer(null);
    setPreview(null);
    setValue('');
    setNote('');
    load();
    await refresh();
  }, t('common.saved'));

  const flagged = (preview?.impact?.rows ?? []).filter((r) => r.flagged);
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="grid grid-cols-5 gap-5">
        <Section className="col-span-3" icon="exchange" title={t('rates.current')} sub={t('rates.hint')}>
          <div className="flex items-end gap-6">
            <div>
              <div className="num text-start text-[56px] font-bold leading-none tracking-tight text-ink-900">{rate ? fmtRate(rate.rateE4, fmt) : '—'}</div>
              <div className="mt-2 text-[13px] text-ink-500">{t('common.syp')} / 1 {t('common.usd')}{rate && <> · {dateTime(rate.effectiveAt, fmt.lang)}</>}</div>
            </div>
          </div>
          <div className="mt-6 grid grid-cols-[1fr_1.4fr_auto] items-end gap-3 border-t border-ink-100 pt-5">
            <Field label={t('rates.newRate')}><input className="input input-lg num text-center text-lg font-semibold" autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void ask()} /></Field>
            <Field label={t('rates.note')}><input className="input input-lg" placeholder={t('common.optional')} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <button className="btn btn-primary btn-lg" disabled={!value} onClick={() => void ask()}><Icon name="refresh" />{t('rates.set')}</button>
          </div>
        </Section>
        <Section flush className="col-span-2" icon="calendar" title={t('rates.history')}>
          <div className="max-h-[22rem] overflow-auto">
            {history.length === 0 ? <Empty icon="calendar" text={t('common.none')} /> : (
              <table className="tbl">
                <tbody>
                  {history.map((h, i) => {
                    const prev = history[i + 1];
                    const up = prev ? h.rateE4 > prev.rateE4 : null;
                    return (
                      <tr key={h.id}>
                        <td>
                          <div className="text-[13px] text-ink-700">{dateTime(h.effectiveAt, fmt.lang)}</div>
                          {h.note && <div className="text-xs text-ink-500">{h.note}</div>}
                        </td>
                        <td className="text-end">
                          <span className="num text-[15px] font-bold">{fmtRate(h.rateE4, fmt)}</span>
                          {up !== null && <span className={`ms-2 text-xs font-semibold ${up ? 'text-red-600' : 'text-emerald-600'}`}>{up ? '▲' : '▼'}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </Section>
      </div>
      <div ref={repriceRef}><Reprice key={offer ? `${offer.bps}` : 'none'} offer={offer} onDone={() => setOffer(null)} /></div>
      {preview && (
        <Dialog title={t('rates.confirmTitle')} icon="exchange" onClose={() => setPreview(null)} wide footer={<><button className="btn" onClick={() => setPreview(null)}>{t('common.cancel')}</button><button className="btn btn-primary min-w-32" onClick={() => void confirm()}><Icon name="check" />{t('common.confirm')}</button></>}>
          <div className="grid grid-cols-3 gap-3">
            <Stat label={t('rates.old')} value={fmtRate(preview.change.oldRateE4, fmt)} />
            <Stat label={t('rates.new')} value={fmtRate(preview.change.newRateE4, fmt)} tone="brand" />
            <Stat label={t('rates.change')} value={bps(preview.change.changeBps)} tone={preview.change.changeBps > 0 ? 'bad' : 'good'} />
          </div>
          <h3 className="mt-5 mb-2 text-[13px] font-bold text-ink-700">{t('rates.impact')}</h3>
          <div className="space-y-2">
            {preview.unrealisedGainUsd !== null && <Callout tone="blue" icon="info">{t('rates.unrealised')}: <b className="num">{money({ currency: 'USD', minor: preview.unrealisedGainUsd }, fmt)}</b></Callout>}
            {preview.impact && <Callout tone={flagged.length ? 'amber' : 'brand'} icon={flagged.length ? 'alert' : 'checkCircle'}>{t('rates.flagged')}: <b>{flagged.length}</b> / {preview.impact.rows.length}</Callout>}
          </div>
          {flagged.length > 0 && (
            <div className="card-flush mt-3 max-h-64 overflow-auto">
              <table className="tbl"><tbody>{flagged.slice(0, 30).map((r, i) => <tr key={i}><td className="num text-ink-500">{String(r.code)}</td><td>{String(r.label)}</td><td className="num text-end font-semibold text-amber-700">{bps(Number(r.marginNewBps ?? 0))}</td></tr>)}</tbody></table>
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}

/** Bulk update of SYP-priced items after a rate change, with a preview (spec §5). */
function Reprice({ offer, onDone }: { offer: { n: number; bps: number } | null; onDone: () => void }) {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [levels, setLevels] = useState<{ id: string; nameAr: string; nameEn: string }[]>([]);
  const [level, setLevel] = useState(String(settings?.shop['sales.defaultPriceLevelId'] ?? ''));
  const [mode, setMode] = useState<'percent' | 'margin'>('percent');
  const [value, setValue] = useState(offer ? bps(offer.bps).replace('%', '') : '');
  const [rows, setRows] = useState<{ priceId: string; code: string; nameAr: string; oldE4: number; newE4: number }[] | null>(null);
  useEffect(() => void call<typeof levels>('priceLevels.list').then(setLevels), []);
  const input = () => {
    const v = parseDecimal(value, 2);
    if (v === null) throw new Error(t('errors.invalid_input', { detail: value }));
    return { priceLevelId: level, mode, bps: Number(v) };
  };
  const showPreview = () => act(async () => setRows(await call<NonNullable<typeof rows>>('reprice.preview', input())));
  // Right after a rate change the new prices are worked out already; nothing changes until Apply.
  useEffect(() => {
    if (offer) void showPreview();
  }, []);
  if (!can('price.edit')) return null;
  return (
    <Section icon="tag" title={t('rates.reprice')} sub={t('rates.repriceHint')}>
      {offer && <div className="mb-4" data-testid="reprice-offer"><Callout tone="amber" icon="tag">{t('rates.offer', { n: offer.n, pct: bps(offer.bps) })}</Callout></div>}
      <div className="grid grid-cols-[1fr_1.6fr_0.8fr_auto] items-end gap-3">
        <Field label={t('rates.level')}>
          <select className="input" value={level} onChange={(e) => setLevel(e.target.value)}>{levels.map((l) => <option key={l.id} value={l.id}>{fmt.lang === 'en' ? l.nameEn : l.nameAr}</option>)}</select>
        </Field>
        <div>
          <span className="label">{t('common.type')}</span>
          <Segmented className="w-full" value={mode} onChange={setMode} options={[['percent', t('rates.byPercent')], ['margin', t('rates.toMargin')]]} />
        </div>
        <Field label={t('rates.value')}><input className="input num text-center" value={value} onChange={(e) => setValue(e.target.value)} placeholder={mode === 'percent' ? '8.7' : '25'} /></Field>
        <div className="flex gap-2">
          <button className="btn" disabled={!value} onClick={() => void showPreview()}><Icon name="search" />{t('rates.preview')}</button>
          <button
            className="btn btn-primary"
            disabled={!rows || rows.length === 0}
            onClick={() =>
              void act(async () => {
                const n = await withApproval((tok) => call<number>('reprice.apply', { input: input(), approvalToken: tok.approvalToken ?? null }));
                setRows(null);
                onDone();
                return n;
              }, t('common.saved'))
            }
          >
            <Icon name="check" />{t('rates.apply')}
          </button>
        </div>
      </div>
      {rows && rows.length === 0 && <div className="mt-4"><Callout tone="blue" icon="info">{t('rates.noChanges')}</Callout></div>}
      {rows && rows.length > 0 && (
        <div className="card-flush mt-4 max-h-80 overflow-auto">
          <div className="border-b border-ink-100 px-4 py-2.5"><Badge tone="brand">{t('reports.rows', { n: rows.length })}</Badge></div>
          <table className="tbl">
            <thead><tr><th className="w-28">{t('common.code')}</th><th>{t('common.name')}</th><th className="text-end">{t('rates.oldPrice')}</th><th className="text-end">{t('rates.newPrice')}</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.priceId}><td className="num text-ink-500">{r.code}</td><td className="font-semibold">{r.nameAr}</td><td className="num text-end text-ink-500 line-through decoration-ink-300">{unitPrice('SYP', r.oldE4, fmt)}</td><td className="num text-end font-bold">{unitPrice('SYP', r.newE4, fmt)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
