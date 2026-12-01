/**
 * The sale screen (spec §8). Keyboard first:
 *   F2 search · F3 customer · F5 park · F6 parked · F7 return · F8 invoice discount
 *   F9 quantity · F10 currency · F12 pay · ↑/↓ select line · + / − quantity · Del remove line
 * Prices and totals always come from the main process (sales.price), never from here.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Money } from '@azizpos/core';
import type { Cart, CartLine } from '../../../shared/sales';
import { call, ApiError } from '../api';
import { useApp } from '../state';
import { money, qty as fmtQty, unitPrice, parseQty, parseUnitPrice, parseAmount, rate as fmtRate, dateTime } from '../lib/format';
import { Dialog, Empty, Field, useAction, useErrorText, useToast, useWithApproval } from '../components/ui';
import { ItemSearch, PartyPicker, itemDetail, type ItemDetail, type PartyRow } from '../components/pickers';
import { PaymentDialog } from './PaymentDialog';
import { ReturnDialog } from './ReturnDialog';

interface PricedLine {
  itemId: string;
  unitId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  unitNameAr: string;
  unitNameEn: string | null;
  qtyE3: number;
  unitPriceE4: number;
  overridden: boolean;
  stockQtyE3: number;
  totals: { gross: Money; lineDiscount: Money; net: Money };
}
export interface PricedCart {
  currency: 'USD' | 'SYP';
  rateE4: number;
  lines: PricedLine[];
  totals: { gross: Money; lineDiscounts: Money; invoiceDiscount: Money; net: Money; tax: Money; roundingAdjustment: Money; total: Money };
  otherTotal: Money;
  priceLevelId: string;
}

const emptyCart = (currency: 'USD' | 'SYP', priceLevelId: string | null): Cart => ({ currency, partyId: null, priceLevelId, lines: [], discount: null, draftId: null });

export function Sale() {
  const { t } = useTranslation();
  const { settings, shift, fmt, refresh } = useApp();
  const act = useAction();
  const toast = useToast();
  const errText = useErrorText();
  const defaultCurrency = settings?.shop['currency.defaultInvoiceCurrency'] ?? 'USD';
  const [cart, setCart] = useState<Cart>(() => emptyCart(defaultCurrency, null));
  const [priced, setPriced] = useState<PricedCart | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const [party, setParty] = useState<PartyRow | null>(null);
  const [dialog, setDialog] = useState<null | 'pay' | 'party' | 'parked' | 'return' | 'qty' | 'discount' | 'lineDiscount' | 'price' | 'park' | 'recent'>(null);
  const [levels, setLevels] = useState<{ id: string; nameAr: string; nameEn: string }[]>([]);
  const [units, setUnits] = useState<Record<string, ItemDetail['units']>>({});
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => void call<typeof levels>('priceLevels.list').then(setLevels), []);

  // Re-price whenever the cart changes.
  useEffect(() => {
    if (cart.lines.length === 0) {
      setPriced(null);
      setPricingError(null);
      return;
    }
    let live = true;
    call<PricedCart>('sales.price', cart)
      .then((p) => live && (setPriced(p), setPricingError(null)))
      .catch((e: unknown) => live && setPricingError(errText(e)));
    return () => {
      live = false;
    };
  }, [cart, errText]);

  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0);

  const addItem = useCallback(async (hit: { itemId: string; unitId?: string }) => {
    const d = await itemDetail(hit.itemId);
    setUnits((u) => ({ ...u, [hit.itemId]: d.units }));
    const unitId = hit.unitId ?? d.units.find((u) => u.isBase)?.id ?? d.units[0]?.id;
    if (!unitId) return;
    setCart((c) => {
      const i = c.lines.findIndex((l) => l.itemId === hit.itemId && l.unitId === unitId && !l.discount && (l.priceOverrideE4 === null || l.priceOverrideE4 === undefined));
      if (i >= 0) {
        const lines = c.lines.map((l, j) => (j === i ? { ...l, qtyE3: l.qtyE3 + 1000 } : l));
        setSel(i);
        return { ...c, lines };
      }
      setSel(c.lines.length);
      return { ...c, lines: [...c.lines, { itemId: hit.itemId, unitId, qtyE3: 1000 }] };
    });
  }, []);

  const updateLine = (i: number, patch: Partial<CartLine>) => setCart((c) => ({ ...c, lines: c.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i: number) => {
    setCart((c) => ({ ...c, lines: c.lines.filter((_, j) => j !== i) }));
    setSel((s) => Math.max(0, Math.min(s, cart.lines.length - 2)));
  };
  const clear = () => {
    setCart(emptyCart(defaultCurrency, null));
    setParty(null);
    setSel(0);
    focusSearch();
  };

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog) return;
      const inInput = (e.target as HTMLElement)?.tagName === 'INPUT' && e.target !== searchRef.current;
      const map: Record<string, () => void> = {
        F2: focusSearch,
        F3: () => setDialog('party'),
        F5: () => cart.lines.length && setDialog('park'),
        F6: () => setDialog('parked'),
        F7: () => setDialog('return'),
        F8: () => cart.lines.length && setDialog('discount'),
        F9: () => cart.lines.length && setDialog('qty'),
        F10: () => setCart((c) => ({ ...c, currency: c.currency === 'USD' ? 'SYP' : 'USD' })),
        F12: () => cart.lines.length && !pricingError && setDialog('pay'),
      };
      if (map[e.key]) {
        e.preventDefault();
        map[e.key]?.();
        return;
      }
      if (inInput) return;
      if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, cart.lines.length - 1));
      else if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0));
      else if (e.key === 'Delete' && cart.lines[sel]) removeLine(sel);
      else if ((e.key === '+' || e.key === '-') && e.target !== searchRef.current && cart.lines[sel]) {
        const l = cart.lines[sel] as CartLine;
        const next = l.qtyE3 + (e.key === '+' ? 1000 : -1000);
        if (next > 0) updateLine(sel, { qtyE3: next });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!shift) return <Empty text={t('sale.openShiftFirst')} />;

  const L = priced?.lines ?? [];
  const name = (l: { nameAr: string; nameEn: string | null }) => (fmt.lang === 'en' && l.nameEn ? l.nameEn : l.nameAr);
  const selLine = cart.lines[sel];

  return (
    <div className="flex h-full gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex gap-2">
          <div className="flex-1">
            <ItemSearch inputRef={searchRef} autoFocus placeholder={t('sale.scan')} onPick={(h) => void act(() => addItem(h))} priceLevelId={cart.priceLevelId ?? null} />
          </div>
          <button className="btn" onClick={() => setDialog('party')}>
            {t('sale.customer')}: <b>{party ? party.nameAr : t('sale.walkIn')}</b> <span className="kbd">F3</span>
          </button>
          <select className="input w-36" value={cart.priceLevelId ?? ''} onChange={(e) => setCart({ ...cart, priceLevelId: e.target.value || null })}>
            <option value="">{t('sale.priceLevel')}</option>
            {levels.map((l) => <option key={l.id} value={l.id}>{fmt.lang === 'en' ? l.nameEn : l.nameAr}</option>)}
          </select>
          <div className="flex overflow-hidden rounded-lg border border-slate-300">
            {(['USD', 'SYP'] as const).map((c) => (
              <button key={c} onClick={() => setCart({ ...cart, currency: c })} className={`px-3 text-sm font-semibold ${cart.currency === c ? 'bg-emerald-600 text-white' : 'bg-white'}`}>{c === 'USD' ? '$' : 'ل.س'}</button>
            ))}
          </div>
        </div>

        <div className="card min-h-0 flex-1 overflow-auto p-0">
          {cart.lines.length === 0 ? (
            <Empty text={t('sale.empty')} />
          ) : (
            <table className="tbl">
              <thead>
                <tr><th>#</th><th>{t('sale.item')}</th><th>{t('common.unit')}</th><th className="text-end">{t('common.qty')}</th><th className="text-end">{t('sale.unitPrice')}</th><th className="text-end">{t('sale.discount')}</th><th className="text-end">{t('sale.lineTotal')}</th><th /></tr>
              </thead>
              <tbody>
                {cart.lines.map((cl, i) => {
                  const p = L[i];
                  const us = units[cl.itemId] ?? [];
                  return (
                    <tr key={i} className={i === sel ? 'sel' : ''} onClick={() => setSel(i)}>
                      <td className="text-slate-400">{i + 1}</td>
                      <td>
                        <div className="font-medium">{p ? name(p) : '…'}</div>
                        <div className="text-xs text-slate-400">{p?.code} · {t('sale.stock')}: <span className="num">{p ? fmtQty(p.stockQtyE3, fmt) : ''}</span></div>
                      </td>
                      <td>
                        <select className="input py-0.5" value={cl.unitId} onChange={(e) => updateLine(i, { unitId: e.target.value, priceOverrideE4: null })}>
                          {us.map((u) => <option key={u.id} value={u.id}>{fmt.lang === 'en' && u.nameEn ? u.nameEn : u.nameAr}</option>)}
                        </select>
                      </td>
                      <td className="num text-end">
                        <input className="input w-20 py-0.5 text-end" value={fmtQty(cl.qtyE3)} onChange={(e) => { const q = parseQty(e.target.value); if (q) updateLine(i, { qtyE3: q }); }} />
                      </td>
                      <td className={`num text-end ${p?.overridden ? 'text-amber-700' : ''}`} onDoubleClick={() => { setSel(i); setDialog('price'); }}>{p ? unitPrice(cart.currency, p.unitPriceE4, fmt) : ''}</td>
                      <td className="num cursor-pointer text-end text-slate-500" onDoubleClick={() => { setSel(i); setDialog('lineDiscount'); }}>{p && p.totals.lineDiscount.minor ? money(p.totals.lineDiscount, fmt) : '—'}</td>
                      <td className="num text-end font-semibold">{p ? money(p.totals.net, fmt) : ''}</td>
                      <td><button className="text-slate-400 hover:text-red-600" onClick={() => removeLine(i)}>✕</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        {pricingError && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{pricingError}</div>}
        <div className="flex flex-wrap gap-2 text-xs text-slate-500">
          {[['F2', t('common.search')], ['F3', t('sale.customer')], ['F5', t('sale.park')], ['F6', t('sale.parked')], ['F7', t('sale.returns')], ['F8', t('sale.invoiceDiscount')], ['F9', t('sale.qty')], ['F10', t('sale.currency')], ['F12', t('sale.pay')], ['Del', t('sale.removeLine')]].map(([k, l]) => (
            <span key={k}><span className="kbd">{k}</span> {l}</span>
          ))}
        </div>
      </div>

      <aside className="flex w-80 shrink-0 flex-col gap-3">
        <div className="card space-y-1.5 text-sm">
          <Row label={t('sale.subtotal')} value={priced ? money(priced.totals.gross, fmt) : '—'} />
          {priced && priced.totals.lineDiscounts.minor + priced.totals.invoiceDiscount.minor > 0 && (
            <Row label={t('sale.discounts')} value={`-${money({ currency: priced.currency, minor: priced.totals.lineDiscounts.minor + priced.totals.invoiceDiscount.minor }, fmt)}`} />
          )}
          {priced && priced.totals.tax.minor > 0 && <Row label={t('sale.tax')} value={money(priced.totals.tax, fmt)} />}
          <div className="border-t border-slate-200 pt-2">
            <div className="text-xs text-slate-500">{t('sale.total')}</div>
            <div className="num text-3xl font-bold text-emerald-700">{priced ? money(priced.totals.total, fmt) : '—'}</div>
            <div className="num mt-1 text-lg text-slate-600">{priced ? money(priced.otherTotal, fmt) : ''}</div>
            {priced && <div className="text-xs text-slate-400">{t('header.rate')} {fmtRate(priced.rateE4, fmt)}</div>}
          </div>
        </div>
        <button className="btn btn-primary py-4 text-lg" disabled={!priced || !!pricingError} onClick={() => setDialog('pay')}>{t('sale.pay')}</button>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn" disabled={!cart.lines.length} onClick={() => setDialog('park')}>{t('sale.park')}</button>
          <button className="btn" onClick={() => setDialog('parked')}>{t('sale.parked')}</button>
          <button className="btn" onClick={() => setDialog('return')}>{t('sale.returns')}</button>
          <button className="btn" disabled={!cart.lines.length} onClick={() => setDialog('discount')}>{t('sale.invoiceDiscount')}</button>
          <button className="btn" onClick={() => setDialog('recent')}>{t('sale.recent')}</button>
          <button className="btn" onClick={clear}>{t('sale.clear')}</button>
        </div>
      </aside>

      {dialog === 'pay' && priced && (
        <PaymentDialog
          cart={cart}
          priced={priced}
          party={party}
          onClose={() => { setDialog(null); focusSearch(); }}
          onPosted={(r) => {
            toast(t('sale.posted', { number: r.number }) + (r.change ? ` — ${t('sale.change')}: ${money(r.change, fmt)}` : ''));
            if (r.printError) toast(t('sale.printFailed', { error: r.printError }), 'error');
            setDialog(null);
            clear();
            void refresh();
          }}
        />
      )}
      {dialog === 'party' && <PartyPicker kind="customer" onClose={() => setDialog(null)} onPick={(p) => { setParty(p); setCart({ ...cart, partyId: p?.id ?? null }); setDialog(null); focusSearch(); }} />}
      {dialog === 'parked' && (
        <ParkedDialog
          onClose={() => setDialog(null)}
          onResume={async (id) => {
            const r = await call<{ cart: Cart; parkedRateE4: number; currentRateE4: number; rateChanged: boolean }>('sales.resume', { id });
            for (const l of r.cart.lines) { const d = await itemDetail(l.itemId); setUnits((u) => ({ ...u, [l.itemId]: d.units })); }
            setCart(r.cart);
            setParty(null);
            if (r.rateChanged) toast(t('sale.rateChanged', { old: fmtRate(r.parkedRateE4, fmt), new: fmtRate(r.currentRateE4, fmt) }), 'info');
            setDialog(null);
          }}
        />
      )}
      {dialog === 'park' && (
        <PromptDialog title={t('sale.park')} label={t('parkedDlg.label')} onClose={() => setDialog(null)} onOk={(label) => void act(async () => { await call('sales.park', { cart, label: label || null }); clear(); setDialog(null); }, t('common.saved'))} />
      )}
      {dialog === 'qty' && selLine && (
        <PromptDialog title={t('sale.qty')} label={t('common.qty')} initial={fmtQty(selLine.qtyE3)} onClose={() => setDialog(null)} onOk={(v) => { const q = parseQty(v); if (q) updateLine(sel, { qtyE3: q }); setDialog(null); focusSearch(); }} />
      )}
      {dialog === 'price' && selLine && (
        <PromptDialog title={t('sale.priceOverride')} label={t('sale.unitPrice')} onClose={() => setDialog(null)} onOk={(v) => { const e4 = parseUnitPrice(v, cart.currency, fmt); updateLine(sel, { priceOverrideE4: v.trim() === '' ? null : e4 }); setDialog(null); }} />
      )}
      {(dialog === 'discount' || dialog === 'lineDiscount') && (
        <DiscountDialog
          currency={cart.currency}
          onClose={() => setDialog(null)}
          onOk={(d) => {
            if (dialog === 'discount') setCart({ ...cart, discount: d });
            else updateLine(sel, { discount: d });
            setDialog(null);
            focusSearch();
          }}
        />
      )}
      {dialog === 'return' && <ReturnDialog onClose={() => { setDialog(null); focusSearch(); }} />}
      {dialog === 'recent' && <RecentDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-slate-500">{label}</span>
      <span className="num font-medium">{value}</span>
    </div>
  );
}

export function PromptDialog({ title, label, initial, onOk, onClose }: { title: string; label: string; initial?: string; onOk: (v: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState(initial ?? '');
  return (
    <Dialog title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => onOk(v)}>{t('common.ok')}</button></>}>
      <Field label={label}>
        <input className="input num" autoFocus value={v} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onOk(v)} />
      </Field>
    </Dialog>
  );
}

function DiscountDialog({ currency, onOk, onClose }: { currency: 'USD' | 'SYP'; onOk: (d: Cart['discount']) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const [kind, setKind] = useState<'percent' | 'amount'>('percent');
  const [v, setV] = useState('');
  const ok = () => {
    if (v.trim() === '') return onOk(null);
    if (kind === 'percent') {
      const bps = parseUnitPrice(v, 'USD', fmt);
      if (bps !== null) onOk({ kind: 'percent', bps: Math.min(10_000, Number(BigInt(bps) / 100n)) });
    } else {
      const m = parseAmount(v, currency, fmt);
      if (m) onOk({ kind: 'amount', minor: m.minor });
    }
  };
  return (
    <Dialog title={t('sale.discount')} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={ok}>{t('common.ok')}</button></>}>
      <div className="mb-2 flex gap-2">
        <button className={`btn flex-1 ${kind === 'percent' ? 'btn-primary' : ''}`} onClick={() => setKind('percent')}>{t('sale.percent')}</button>
        <button className={`btn flex-1 ${kind === 'amount' ? 'btn-primary' : ''}`} onClick={() => setKind('amount')}>{t('sale.fixed')}</button>
      </div>
      <input className="input num" autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} />
    </Dialog>
  );
}

function ParkedDialog({ onResume, onClose }: { onResume: (id: string) => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const [rows, setRows] = useState<{ id: string; label: string | null; updatedAt: number; lineCount: number; currency: string }[]>([]);
  const load = useCallback(() => void call<typeof rows>('sales.parked').then(setRows), []);
  useEffect(load, [load]);
  return (
    <Dialog title={t('parkedDlg.title')} onClose={onClose} wide>
      {rows.length === 0 && <Empty text={t('common.none')} />}
      <table className="tbl">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.label ?? '—'}</td>
              <td className="text-slate-500">{dateTime(r.updatedAt, fmt.lang)}</td>
              <td>{t('parkedDlg.lines', { n: r.lineCount })}</td>
              <td className="text-end">
                <button className="btn btn-primary me-2" onClick={() => void act(() => onResume(r.id))}>{t('parkedDlg.resume')}</button>
                <button className="btn" onClick={() => void act(async () => { await withApproval((tok) => call('sales.voidDraft', { id: r.id, approvalToken: tok.approvalToken ?? null })); load(); })}>{t('parkedDlg.void')}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}

function RecentDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [rows, setRows] = useState<{ id: string; number: string; type: string; docDate: number; currency: 'USD' | 'SYP'; total: number }[]>([]);
  useEffect(() => void call<typeof rows>('sales.recent').then(setRows), []);
  return (
    <Dialog title={t('sale.recent')} onClose={onClose} wide>
      <table className="tbl">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="num">{r.number}</td>
              <td>{t(`documents.types.${r.type}`)}</td>
              <td className="text-slate-500">{dateTime(r.docDate, fmt.lang)}</td>
              <td className="num text-end">{money({ currency: r.currency, minor: r.total }, fmt)}</td>
              <td className="text-end"><button className="btn" onClick={() => void act(() => call('print.document', { id: r.id, format: 'receipt', copy: true }), t('common.done'))}>{t('sale.reprint')}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}

export { ApiError };
