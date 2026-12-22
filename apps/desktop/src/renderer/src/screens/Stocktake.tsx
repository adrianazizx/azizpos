import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { searchTokens, normalizeArabic } from '@azizpos/core';
import { call } from '../api';
import { useApp } from '../state';
import { dateTime, money, parseQty, qty as fmtQty } from '../lib/format';
import { Badge, Callout, Check, Empty, Field, SearchInput, Section, Segmented, isDialogOpen, useAction, useConfirm, useToast, useWithApproval } from '../components/ui';
import { Icon } from '../components/icons';
import { scanFeedback } from '../lib/sound';
import { useScanner } from '../lib/scanner';
import type { Stocktake, StocktakeLine } from '../../../shared/stocktake';

type Show = 'all' | 'left' | 'counted' | 'diff';

/** "0" is a real count: none on the shelf. `parseQty` refuses it, so it is read here. */
const parseCount = (text: string): number | null => (/^[0٠]+([.,][0٠]*)?$/.test(text.trim()) ? 0 : parseQty(text));

/**
 * Counting the stock with a scanner (DECISIONS T85). Scan an item and its count box is ready; or count by
 * scanning every piece. Each number is saved the moment it is entered, so the till can sell in between and
 * nothing is lost. The difference is against the stock when the item was counted.
 */
export function StocktakeTab({ warehouses }: { warehouses: { id: string; code: string; nameAr: string }[] }) {
  const { t } = useTranslation();
  const act = useAction();
  const [st, setSt] = useState<Stocktake | null | undefined>(undefined);
  useEffect(() => void call<Stocktake | null>('stocktake.current').then(setSt).catch(() => setSt(null)), []);
  const [wh, setWh] = useState('');
  const [cat, setCat] = useState('');
  const [cats, setCats] = useState<{ id: string; nameAr: string; code: string | null }[]>([]);
  useEffect(() => void call<typeof cats>('categories.list').then(setCats), []);

  if (st === undefined) return <div className="py-14 text-center text-[13px] text-ink-500">{t('common.loading')}</div>;
  if (st) return <Counting st={st} setSt={setSt} warehouse={warehouses.find((w) => w.id === st.warehouseId)?.nameAr ?? ''} category={cats.find((c) => c.id === st.categoryId)?.nameAr ?? null} />;
  return (
    <Section icon="hash" title={t('stocktake.startTitle')} sub={t('stocktake.startHint')} className="mx-auto max-w-2xl">
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('common.warehouse')}>
          <select className="input" value={wh} onChange={(e) => setWh(e.target.value)}>
            <option value="">{t('stock.defaultWh')}</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.nameAr}</option>)}
          </select>
        </Field>
        <Field label={t('catalog.category')}>
          <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">{t('catalog.allCategories')}</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.code ? `${c.code} — ${c.nameAr}` : c.nameAr}</option>)}
          </select>
        </Field>
      </div>
      <button className="btn btn-primary btn-lg mt-4 w-full" onClick={() => void act(async () => setSt(await call<Stocktake>('stocktake.start', { warehouseId: wh || null, categoryId: cat || null })))}><Icon name="hash" />{t('stocktake.start')}</button>
    </Section>
  );
}

function Counting({ st, setSt, warehouse, category }: { st: Stocktake; setSt: Dispatch<SetStateAction<Stocktake | null | undefined>>; warehouse: string; category: string | null }) {
  const { t } = useTranslation();
  const { fmt, can, settings } = useApp();
  const act = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const withApproval = useWithApproval();
  const [show, setShow] = useState<Show>('all');
  const [q, setQ] = useState('');
  const [each, setEach] = useState(false);
  const [now, setNow] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLInputElement>());
  const searchRef = useRef<HTMLDivElement>(null);
  const seeCost = can('cost.view');

  const put = (l: StocktakeLine) => setSt((s) => s && { ...s, lines: s.lines.some((x) => x.id === l.id) ? s.lines.map((x) => (x.id === l.id ? l : x)) : [...s.lines, l] });
  const save = (id: string, countedQtyE3: number | null) => act(async () => put(await call<StocktakeLine>('stocktake.count', { itemId: id, countedQtyE3 })));

  // Scans in order: a fast hand scans the next piece before the last one answered.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const jumpTo = useRef<string | null>(null);
  const scan = (code: string) => {
    queue.current = queue.current.then(() =>
      act(async () => {
        const l = await call<StocktakeLine | null>('stocktake.scan', { code, add: each });
        if (!l) {
          scanFeedback('error', settings?.device.scanSound);
          return toast(t('scan.notFound', { code }), 'error');
        }
        scanFeedback('ok', settings?.device.scanSound);
        setQ('');
        setShow('all');
        setNow(l.id);
        put(l);
        jumpTo.current = l.id;
      }),
    );
  };
  useScanner({ mode: () => (isDialogOpen() ? 'block' : 'take'), onScan: scan, onBlocked: () => scanFeedback('error', settings?.device.scanSound) });
  // After the list shows the scanned item: bring it into view, and put the cursor in its box unless scans do the counting.
  useEffect(() => {
    const id = jumpTo.current;
    const box = id ? rows.current.get(id) : null;
    if (!box) return;
    jumpTo.current = null;
    box.scrollIntoView({ block: 'center' });
    if (!each) {
      box.focus();
      box.select();
    }
  });

  const counted = st.lines.filter((l) => l.countedQtyE3 !== null);
  const diffs = counted.filter((l) => l.deltaQtyE3 !== 0);
  const value = diffs.reduce((a, l) => a + (l.valueUsd ?? 0), 0);
  const visible = useMemo(() => {
    const tokens = searchTokens(q);
    return st.lines.filter((l) => {
      if (show === 'left' && l.countedQtyE3 !== null) return false;
      if (show === 'counted' && l.countedQtyE3 === null) return false;
      if (show === 'diff' && !l.deltaQtyE3) return false;
      if (tokens.length === 0) return true;
      const text = normalizeArabic(`${l.code} ${l.nameAr} ${l.nameEn ?? ''}`);
      return tokens.every((x) => text.includes(x));
    });
  }, [st.lines, show, q]);
  const shown = visible.slice(0, 400);
  const usd = (minor: number) => money({ currency: 'USD', minor }, fmt);

  const post = () =>
    act(async () => {
      await queue.current;
      const left = st.lines.length - counted.length;
      const body = [t('stocktake.postBody', { counted: counted.length, diffs: diffs.length }), left > 0 ? t('stocktake.postLeft', { n: left }) : null].filter(Boolean).join(' ');
      if (!(await confirm({ title: t('stocktake.postTitle'), body, confirmLabel: t('stocktake.post') }))) return;
      const r = await withApproval((tok) => call<{ number: string } | null>('stocktake.post', { notes: null, approvalToken: tok.approvalToken ?? null }));
      toast(r ? t('stocktake.posted', { number: r.number }) : t('stocktake.matched'));
      setSt(null);
    });
  const discard = () =>
    act(async () => {
      if (!(await confirm({ title: t('stocktake.discardTitle'), body: t('stocktake.discardBody', { n: counted.length }), confirmLabel: t('stocktake.discard'), danger: true }))) return;
      await call('stocktake.discard');
      setSt(null);
    });

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0">
            <div className="text-[15px] font-bold text-ink-900">{warehouse}{category && <> · {category}</>}</div>
            <div className="text-xs text-ink-500">{t('stocktake.since', { at: dateTime(st.startedAt, fmt.lang) })} · {t('stocktake.autoSaved')}</div>
          </div>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <Badge tone="brand"><span className="num" data-testid="stocktake-progress">{counted.length} / {st.lines.length}</span> {t('stocktake.countedWord')}</Badge>
            {diffs.length > 0 && <Badge tone="amber">{t('stocktake.diffs', { n: diffs.length })}{seeCost && <span className="num ms-1">{usd(value)}</span>}</Badge>}
            <button className="btn btn-ghost hover:!text-red-700" onClick={() => void discard()}>{t('stocktake.discard')}</button>
            <button className="btn btn-primary" disabled={counted.length === 0} onClick={() => void post()}><Icon name="check" />{t('stocktake.post')}</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-ink-100 pt-3">
          <div ref={searchRef}><SearchInput className="w-80" value={q} onChange={setQ} autoFocus placeholder={t('stocktake.search')} onKeyDown={(e) => { if (e.key === 'Enter' && shown[0]) { rows.current.get(shown[0].id)?.focus(); } }} /></div>
          <Segmented<Show> value={show} onChange={setShow} options={[['all', t('common.all')], ['left', t('stocktake.left')], ['counted', t('stocktake.countedOnly')], ['diff', t('stocktake.withDiff')]]} />
          <Check label={t('stocktake.each')} checked={each} onChange={setEach} />
        </div>
      </div>
      {each && <Callout tone="brand" icon="scan">{t('stocktake.eachHint')}</Callout>}
      <div className="card-flush max-h-[calc(100vh-330px)] min-h-64 overflow-auto">
        {shown.length === 0 ? <Empty icon="search" text={t('common.none')} /> : (
          <table className="tbl">
            <thead><tr><th className="w-28">{t('common.code')}</th><th>{t('common.name')}</th><th className="w-28 text-end">{t('stock.system')}</th><th className="w-36">{t('stock.counted')}</th><th className="w-28 text-end">{t('stock.variance')}</th>{seeCost && <th className="w-28 text-end">{t('stock.value')}</th>}</tr></thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id} className={l.id === now ? 'sel' : ''}>
                  <td className="num text-ink-500">{l.code}</td>
                  <td className="font-semibold">{fmt.lang === 'en' && l.nameEn ? l.nameEn : l.nameAr}</td>
                  <td className="num text-end text-ink-600">{fmtQty(l.systemQtyE3, fmt)}</td>
                  <td>
                    <CountBox
                      line={l}
                      register={(el) => { if (el) rows.current.set(l.id, el); else rows.current.delete(l.id); }}
                      onSave={(v) => { setNow(l.id); return save(l.id, v); }}
                      onEnter={() => {
                        const next = shown[shown.indexOf(l) + 1];
                        if (q || !next) searchRef.current?.querySelector('input')?.focus();
                        else rows.current.get(next.id)?.focus();
                      }}
                    />
                  </td>
                  <td className={`num text-end font-semibold ${l.deltaQtyE3 === null ? 'text-ink-300' : l.deltaQtyE3 < 0 ? 'text-red-600' : l.deltaQtyE3 > 0 ? 'text-emerald-700' : 'text-ink-400'}`}>{l.deltaQtyE3 === null ? '' : l.deltaQtyE3 === 0 ? <Icon name="check" className="inline size-4 text-emerald-600" /> : `${l.deltaQtyE3 > 0 ? '+' : ''}${fmtQty(l.deltaQtyE3, fmt)}`}</td>
                  {seeCost && <td className="num text-end">{l.deltaQtyE3 ? usd(l.valueUsd ?? 0) : ''}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {visible.length > shown.length && <p className="border-t border-ink-100 px-4 py-3 text-xs text-ink-500">{t('stocktake.moreRows', { n: visible.length - shown.length })}</p>}
      </div>
    </div>
  );
}

/** One count: saved when the box is left or on Enter; empty takes the count away. */
function CountBox({ line, register, onSave, onEnter }: { line: StocktakeLine; register: (el: HTMLInputElement | null) => void; onSave: (qtyE3: number | null) => Promise<unknown>; onEnter: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const saved = line.countedQtyE3 === null ? '' : fmtQty(line.countedQtyE3);
  const typed = text ?? saved;
  const bad = text !== null && text.trim() !== '' && parseCount(text) === null;
  const commit = () => {
    if (text === null || bad) return;
    const v = text.trim() === '' ? null : parseCount(text);
    setText(null);
    if (v !== line.countedQtyE3) void onSave(v);
  };
  return (
    <input
      ref={register}
      className={`input input-sm num text-center ${bad ? '!border-red-400' : ''}`}
      inputMode="decimal"
      aria-label={`${t('stock.counted')} — ${line.nameAr}`}
      value={typed}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || bad) return;
        e.preventDefault();
        commit();
        onEnter();
      }}
    />
  );
}
