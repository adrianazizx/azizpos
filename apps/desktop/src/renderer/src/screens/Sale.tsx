/**
 * The sale screen (spec §8). Keyboard first:
 *   F2 search · F3 customer · F4 new customer · F5 park · F6 parked · F7 return · F8 invoice discount
 *   F9 quantity · F10 currency · F11 change price · F12 pay · ↑/↓ select line · + / − quantity · Del remove line
 * Scans reach the invoice whatever has the focus, also while the payment window is open (useScanner, T81).
 * Prices and totals always come from the main process (sales.price), never from here.
 * Every priced line, at the listed price or a changed one, is checked against cost (sales.checkPrices, T62, T80).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { convert, convertUnit, type Money } from '@azizpos/core';
import type { Cart, CartLine } from '../../../shared/sales';
import { priceCheckKey as checkKey, priceCheckLines, type LinePriceCheck } from '../../../shared/costs';
import { call, ApiError } from '../api';
import { useApp } from '../state';
import { bps as fmtBps, money, qty as fmtQty, unitPrice, parseQty, parseUnitPrice, parseAmount, rate as fmtRate, dateTime, expiryText } from '../lib/format';
import { Badge, Callout, Dialog, Empty, Field, Kbd, Segmented, currencyMark, initials, isDialogOpen, openDialogCount, useAction, useConfirm, useErrorText, useToast, useWithApproval } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { ItemSearch, PartyPicker, cachedItem, itemDetail, useBalanceText, type ItemDetail, type PartyRow } from '../components/pickers';
import { QtyInput } from '../components/qtyInput';
import { QuickItemsBar, QuickItemsDialog, useQuickItems } from '../components/quickItems';
import { scanFeedback } from '../lib/sound';
import { useScanner } from '../lib/scanner';
import { ExpiryBadge, SerialDialog, trackingStock, type BatchStock } from '../components/tracking';
import { PaymentDialog } from './PaymentDialog';
import { PriceDialog } from './PriceDialog';
import { ltr } from '../components/costs';
import { ReturnDialog } from './ReturnDialog';
import { DocumentDialog } from './DocumentDialog';
import { useNav } from '../nav';

export interface PricedLine {
  itemId: string;
  unitId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  unitNameAr: string;
  unitNameEn: string | null;
  qtyE3: number;
  baseQtyE3: number;
  factorE3: number;
  /** The listed price in the invoice currency (also when overridden); null when the item has no price. */
  listedPriceE4: number | null;
  unitPriceE4: number;
  overridden: boolean;
  discount: CartLine['discount'];
  stockQtyE3: number;
  totals: { gross: Money; lineDiscount: Money; net: Money };
  trackBatches: boolean;
  trackSerials: boolean;
  batchNo: string | null;
  expiryDate: number | null;
  batches: BatchStock[];
  serials: string[];
  /** No price at this level and none typed: priced at zero, cannot be paid. */
  noPrice: boolean;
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

/**
 * Switch the invoice currency. Prices typed by hand and amount discounts are in the invoice
 * currency, so they are converted at the rate ($10 must not become 10 pounds); without a rate
 * they are dropped and the listed prices apply.
 */
function inCurrency(c: Cart, to: 'USD' | 'SYP', rateE4: number | null): Cart {
  if (c.currency === to) return c;
  const disc = (d: Cart['discount']): Cart['discount'] => (d?.kind === 'amount' ? (rateE4 ? { kind: 'amount', minor: convert({ currency: c.currency, minor: d.minor }, to, rateE4).minor } : null) : (d ?? null));
  return {
    ...c,
    currency: to,
    discount: disc(c.discount),
    lines: c.lines.map((l) => ({
      ...l,
      priceOverrideE4: l.priceOverrideE4 === null || l.priceOverrideE4 === undefined || !rateE4 ? null : convertUnit({ currency: c.currency, e4: l.priceOverrideE4 }, to, rateE4).e4,
      discount: disc(l.discount ?? null),
    })),
  };
}

/** The sale just posted: its change stays on screen until the next item is scanned. */
interface LastSale {
  id: string;
  number: string;
  change: Money | null;
  debt: Money | null;
}

export function Sale() {
  const { t } = useTranslation();
  const { settings, shift, fmt, refresh, can, rate } = useApp();
  const nav = useNav();
  const act = useAction();
  const toast = useToast();
  const errText = useErrorText();
  const balanceText = useBalanceText();
  const defaultCurrency = settings?.shop['currency.defaultInvoiceCurrency'] ?? 'USD';
  const [cart, setCart] = useState<Cart>(() => emptyCart(defaultCurrency, null));
  const [priced, setPriced] = useState<PricedCart | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const [party, setParty] = useState<PartyRow | null>(null);
  const [dialog, setDialog] = useState<null | 'pay' | 'party' | 'newCustomer' | 'parked' | 'return' | 'qty' | 'discount' | 'lineDiscount' | 'price' | 'park' | 'recent' | 'serials' | 'quick'>(null);
  const [serialStock, setSerialStock] = useState<string[]>([]);
  const [levels, setLevels] = useState<{ id: string; nameAr: string; nameEn: string }[]>([]);
  const [units, setUnits] = useState<Record<string, ItemDetail['units']>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const searchScan = useRef<((code: string) => void) | null>(null);
  const quick = useQuickItems();
  const confirm = useConfirm();
  const [lastSale, setLastSale] = useState<LastSale | null>(null);
  const [openDoc, setOpenDoc] = useState<string | null>(null);

  useEffect(() => void call<typeof levels>('priceLevels.list').then(setLevels), []);

  // The open cart is kept by the main process (DECISIONS T53): it comes back after another
  // screen, a logout or a restart, and each change is saved a moment after it is made.
  const [restored, setRestored] = useState(false);
  const restoredRef = useRef(false);
  const savedCart = useRef('');
  const latestCart = useRef(cart);
  latestCart.current = cart;
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await call<{ cart: Cart; savedRateE4: number | null; currentRateE4: number | null; rateChanged: boolean } | null>('sales.current');
        if (!r || !live) return;
        for (const l of r.cart.lines) {
          const d = await itemDetail(l.itemId);
          setUnits((u) => ({ ...u, [l.itemId]: d.units }));
        }
        const p = r.cart.partyId ? await call<PartyRow>('parties.get', { id: r.cart.partyId }).catch(() => null) : null;
        // Something was scanned while this loaded: keep what the cashier is doing now.
        if (!live || latestCart.current.lines.length > 0) return;
        savedCart.current = JSON.stringify(r.cart);
        setCart(r.cart);
        setParty(p);
        if (r.rateChanged && r.savedRateE4 !== null && r.currentRateE4 !== null) toast(t('sale.rateChangedSince', { old: fmtRate(r.savedRateE4, fmt), new: fmtRate(r.currentRateE4, fmt) }), 'info');
      } catch {
        /* nothing to bring back */
      } finally {
        if (live) {
          restoredRef.current = true;
          setRestored(true);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!restored) return;
    const json = JSON.stringify(cart);
    if (json === savedCart.current) return;
    const h = setTimeout(() => {
      savedCart.current = json;
      void call('sales.saveCurrent', { cart }).catch(() => undefined);
    }, 250);
    return () => clearTimeout(h);
  }, [cart, restored]);
  // Leaving the screen: save at once what the delay above has not saved yet.
  useEffect(
    () => () => {
      const json = JSON.stringify(latestCart.current);
      if (restoredRef.current && json !== savedCart.current) void call('sales.saveCurrent', { cart: latestCart.current }).catch(() => undefined);
    },
    [],
  );

  // How many other invoices are waiting (the badge on Parked).
  const [parkedCount, setParkedCount] = useState(0);
  const countParked = useCallback(() => void call<{ id: string }[]>('sales.parked').then((l) => setParkedCount(l.filter((x) => x.id !== latestCart.current.draftId).length)).catch(() => undefined), []);
  useEffect(countParked, [countParked, cart.draftId]);

  // Serial numbers in stock at this till, offered in the serial dialog.
  const serialItemId = dialog === 'serials' ? cart.lines[sel]?.itemId : undefined;
  useEffect(() => {
    if (!serialItemId) return;
    let live = true;
    void trackingStock(serialItemId).then((s) => live && setSerialStock(s.serials));
    return () => {
      live = false;
    };
  }, [serialItemId]);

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
      .catch((e: unknown) => live && (setPriced(null), setPricingError(errText(e))));
    return () => {
      live = false;
    };
  }, [cart, errText]);

  // Is any line below cost? Every priced line is checked, at the listed price too (T62, T80; numbers only with
  // cost.view). Off the pricing path: a moment after the cart settles.
  const [costChecks, setCostChecks] = useState<Map<string, LinePriceCheck>>(new Map());
  const checkedLines = priced && !pricingError ? priceCheckLines(priced.lines) : [];
  const checkedKey = priced ? JSON.stringify([priced.currency, checkedLines.map(checkKey)]) : '';
  useEffect(() => {
    if (!priced || checkedLines.length === 0) {
      setCostChecks(new Map());
      return;
    }
    let live = true;
    const h = setTimeout(() => {
      call<LinePriceCheck[]>('sales.checkPrices', { currency: priced.currency, lines: checkedLines })
        .then((r) => live && setCostChecks(new Map(r.map((c, k) => [checkKey(checkedLines[k]!), c]))))
        .catch(() => undefined);
    }, 150);
    return () => {
      live = false;
      clearTimeout(h);
    };
    // checkedKey stands for priced.currency and checkedLines.
  }, [checkedKey]);
  const switchCurrency = (to: 'USD' | 'SYP') => setCart((c) => inCurrency(c, to, priced?.rateE4 ?? rate?.rateE4 ?? null));

  /** Back to the search box, unless another window opened in the meantime: it keeps its own cursor. */
  const focusSearch = () => setTimeout(() => !isDialogOpen() && searchRef.current?.focus(), 0);

  // A scanned item: its line scrolls into view and flashes once; a sound if the till wants one.
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const [flash, setFlash] = useState({ i: -1, n: 0 });
  const scanSetting = settings?.device.scanSound;
  useEffect(() => {
    if (flash.n === 0) return;
    scanFeedback('ok', scanSetting);
    const row = rowRefs.current[flash.i];
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const from = getComputedStyle(document.documentElement).getPropertyValue('--color-brand-200').trim() || '#aee4cf';
    for (const td of Array.from(row.cells)) td.animate([{ backgroundColor: from }, {}], { duration: 700, easing: 'ease-out' });
  }, [flash]);

  const addItem = useCallback(async (hit: { itemId: string; unitId?: string }) => {
    setLastSale(null);
    const d = await itemDetail(hit.itemId);
    setUnits((u) => ({ ...u, [hit.itemId]: d.units }));
    const unitId = hit.unitId ?? d.units.find((u) => u.isBase)?.id ?? d.units[0]?.id;
    if (!unitId) return;
    if (d.item.trackSerials) {
      // Each piece needs its serial number: scanning the item asks for it (DECISIONS T39).
      setCart((c) => {
        const i = c.lines.findIndex((l) => l.itemId === hit.itemId && l.unitId === unitId && !l.discount && (l.priceOverrideE4 === null || l.priceOverrideE4 === undefined));
        if (i >= 0) {
          setSel(i);
          setFlash((f) => ({ i, n: f.n + 1 }));
          return c;
        }
        setSel(c.lines.length);
        setFlash((f) => ({ i: c.lines.length, n: f.n + 1 }));
        return { ...c, lines: [...c.lines, { itemId: hit.itemId, unitId, qtyE3: 1000, serials: [] }] };
      });
      setDialog('serials');
      return;
    }
    setCart((c) => {
      const i = c.lines.findIndex((l) => l.itemId === hit.itemId && l.unitId === unitId && !l.discount && (l.priceOverrideE4 === null || l.priceOverrideE4 === undefined));
      if (i >= 0) {
        const lines = c.lines.map((l, j) => (j === i ? { ...l, qtyE3: l.qtyE3 + 1000 } : l));
        setSel(i);
        setFlash((f) => ({ i, n: f.n + 1 }));
        return { ...c, lines };
      }
      setSel(c.lines.length);
      setFlash((f) => ({ i: c.lines.length, n: f.n + 1 }));
      return { ...c, lines: [...c.lines, { itemId: hit.itemId, unitId, qtyE3: 1000 }] };
    });
  }, []);

  // A scan while the payment window is open goes on the invoice, never into a money box (T81).
  const payScans = useRef<Promise<void>>(Promise.resolve());
  const scanWhilePaying = (code: string) => {
    payScans.current = payScans.current.then(async () => {
      const exact = await call<{ itemId: string; unitId: string }[]>('catalog.barcode', { code });
      if (exact.length !== 1 || !exact[0]) {
        scanFeedback('error', scanSetting);
        return toast(t('scan.notFound', { code }), 'error');
      }
      await addItem(exact[0]);
      toast(t('scan.added', { name: cachedItem(exact[0].itemId)?.nameAr ?? '' }), 'info');
    }).catch((e: unknown) => toast(errText(e), 'error'));
  };
  useScanner({
    mode: () => {
      if (!shift) return 'native';
      const open = openDialogCount();
      if (document.querySelector('main.hidden')) return 'native'; // a customer's page lies over this screen
      if (dialog === null) return open === 0 ? 'take' : 'block';
      if (open > 1) return 'block'; // an approval or a question is on top
      if (dialog === 'pay') return 'take';
      return dialog === 'serials' || dialog === 'return' || dialog === 'quick' ? 'native' : 'block';
    },
    onScan: (code) => (dialog === 'pay' ? scanWhilePaying(code) : searchScan.current?.(code)),
    onBlocked: () => {
      scanFeedback('error', scanSetting);
      toast(t('scan.finishFirst'), 'error');
    },
  });

  const updateLine = (i: number, patch: Partial<CartLine>) => setCart((c) => ({ ...c, lines: c.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i: number) => {
    setCart((c) => ({ ...c, lines: c.lines.filter((_, j) => j !== i) }));
    setSel((s) => Math.max(0, Math.min(s, cart.lines.length - 2)));
  };
  const stepQty = (i: number, delta: number) => {
    const l = cart.lines[i];
    if (!l) return;
    const next = l.qtyE3 + delta;
    if (next > 0) updateLine(i, { qtyE3: next });
  };
  const clear = () => {
    setCart(emptyCart(defaultCurrency, null));
    setParty(null);
    setSel(0);
    focusSearch();
  };
  /** The Clear button: asks first when there are lines to lose. */
  const askClear = async () => {
    if (cart.lines.length > 0 && !(await confirm({ title: t('sale.clearTitle'), body: t('sale.clearBody', { n: cart.lines.length }), confirmLabel: t('sale.clear'), danger: true }))) return focusSearch();
    setLastSale(null);
    clear();
  };
  // A serial-tracked line needs one serial number per piece before it can be paid.
  const missingSerials = priced?.lines.find((p) => p.trackSerials && p.serials.length * 1000 !== p.baseQtyE3) ?? null;
  const unpriced = priced?.lines.find((p) => p.noPrice) ?? null;
  const canPay = cart.lines.length > 0 && !!priced && !pricingError && !missingSerials && !unpriced;
  // A scan during payment can add an item that cannot be paid yet: back to the invoice, which says why.
  const cannotPay = !!pricingError || !!missingSerials || !!unpriced;
  useEffect(() => {
    if (dialog === 'pay' && cannotPay) setDialog(null);
  }, [dialog, cannotPay]);
  const canAddCustomer = can('party.create') || can('party.edit');
  const setCustomer = (p: PartyRow | null) => {
    setParty(p);
    setCart((c) => ({ ...c, partyId: p?.id ?? null }));
  };
  const pickParty = (p: PartyRow | null) => {
    setCustomer(p);
    setDialog(null);
    focusSearch();
  };

  // Keyboard shortcuts. A layout effect swaps the listener inside the commit, so a key pressed the moment a
  // dialog closes reaches a handler that knows it closed; a plain effect swaps it only after paint (T65).
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog || isDialogOpen()) return;
      const inInput = (e.target as HTMLElement)?.tagName === 'INPUT' && e.target !== searchRef.current;
      const map: Record<string, () => void> = {
        F2: focusSearch,
        F3: () => setDialog('party'),
        F4: () => canAddCustomer && setDialog('newCustomer'),
        F5: () => cart.lines.length && setDialog('park'),
        F6: () => setDialog('parked'),
        F7: () => setDialog('return'),
        F8: () => cart.lines.length && setDialog('discount'),
        F9: () => cart.lines.length && setDialog('qty'),
        F10: () => switchCurrency(cart.currency === 'USD' ? 'SYP' : 'USD'),
        F11: () => cart.lines[sel] && setDialog('price'),
        F12: () => canPay && setDialog('pay'),
      };
      if (map[e.key]) {
        e.preventDefault();
        map[e.key]?.();
        return;
      }
      if (inInput) return;
      if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, cart.lines.length - 1));
      else if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0));
      // Delete removes the selected line, unless it is deleting text typed in the search box.
      else if (e.key === 'Delete' && cart.lines[sel] && !(e.target === searchRef.current && searchRef.current?.value)) removeLine(sel);
      else if ((e.key === '+' || e.key === '-') && e.target !== searchRef.current && cart.lines[sel]) stepQty(sel, e.key === '+' ? 1000 : -1000);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!shift) {
    return (
      <div className="grid h-full place-items-center">
        <div className="card w-full max-w-md">
          <Empty
            icon="clock"
            text={t('sale.noShiftTitle')}
            hint={can('shift.manage') ? t('sale.noShiftHint') : t('sale.noShiftAsk')}
            action={can('shift.manage') && <button className="btn btn-primary btn-lg" onClick={() => nav('shift')}><Icon name="clock" />{t('shift.open')}</button>}
          />
        </div>
      </div>
    );
  }

  const L = priced?.lines ?? [];
  const name = (l: { nameAr: string; nameEn: string | null }) => (fmt.lang === 'en' && l.nameEn ? l.nameEn : l.nameAr);
  const unitName = (u: { nameAr: string; nameEn: string | null }) => (fmt.lang === 'en' && u.nameEn ? u.nameEn : u.nameAr);
  const selLine = cart.lines[sel];
  const checkOf = (p: PricedLine) => (p.noPrice ? undefined : costChecks.get(checkKey(p)));
  const below = (p: PricedLine) => !!checkOf(p)?.below;
  /** How far under which cost (with cost.view), else null. */
  const belowBy = (p: PricedLine) => {
    const c = checkOf(p)?.costs;
    if (!c) return null;
    return [
      c.last && c.last.profitE4 < 0 ? t('sale.priceDlg.belowLast', { amount: ltr(unitPrice('USD', -c.last.profitE4, fmt)) }) : null,
      c.average && c.average.profitE4 < 0 ? t('sale.priceDlg.belowAverage', { amount: ltr(unitPrice('USD', -c.average.profitE4, fmt)) }) : null,
    ].filter(Boolean).join(' · ');
  };
  const belowTitle = (p: PricedLine) => belowBy(p) || t('sale.priceDlg.belowCost');
  // Below cost is a warning, never a block (T62): the note names the items, the owner also sees by how much.
  const belowNames = [...new Set(L.filter(below).map(name))];
  const firstBelow = L.find(below);
  // More on the invoice than the shop has: said on the line, never a block (selling below zero is a setting).
  const needOf = new Map<string, number>();
  for (const p of L) needOf.set(p.itemId, (needOf.get(p.itemId) ?? 0) + p.baseQtyE3);
  const beyondStock = (p: PricedLine) => (needOf.get(p.itemId) ?? 0) > p.stockQtyE3;
  const discounts = priced ? priced.totals.lineDiscounts.minor + priced.totals.invoiceDiscount.minor : 0;

  return (
    <div className="flex h-full gap-4">
      {/* Cart */}
      <section className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <ItemSearch inputRef={searchRef} scanRef={searchScan} autoFocus size="lg" shortcut="F2" placeholder={t('sale.scan')} onPick={(h) => void act(() => addItem(h))} onNotFound={() => scanFeedback('error', scanSetting)} priceLevelId={cart.priceLevelId ?? null} />
          </div>
          <Segmented
            size="lg"
            label={t('sale.currency')}
            value={cart.currency}
            onChange={switchCurrency}
            options={[['USD', <><span className="num">$</span><span className="text-xs font-medium text-ink-400">{t('common.usd')}</span></>], ['SYP', <><span>{currencyMark('SYP')}</span>{fmt.lang !== 'en' && <span className="text-xs font-medium text-ink-400">{t('common.syp')}</span>}</>]]}
          />
        </div>

        <QuickItemsBar items={quick.items} onEdit={() => setDialog('quick')} onPick={(itemId) => { void act(() => addItem({ itemId })); focusSearch(); }} />

        <div className="card-flush flex min-h-0 flex-1 flex-col">
          {cart.lines.length === 0 ? (
            <div className="grid flex-1 place-items-center">
              <Empty
                icon="scan"
                text={t('sale.emptyTitle')}
                hint={t('sale.emptyHint')}
                action={
                  <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-ink-500">
                    {[['F3', t('sale.customer')], ...(canAddCustomer ? [['F4', t('sale.newCustomer')]] : []), ['F6', t('sale.parked')], ['F7', t('sale.returns')], ['F10', t('sale.currency')]].map(([k, l]) => <span key={k} className="flex items-center gap-1.5"><Kbd>{k}</Kbd>{l}</span>)}
                    {quick.items.length === 0 && can('catalog.edit') && <button className="basis-full font-semibold text-brand-700 hover:underline" onClick={() => setDialog('quick')}>{t('quick.addFirst')}</button>}
                  </div>
                }
              />
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-10 text-center">#</th>
                    <th>{t('sale.item')}</th>
                    <th className="w-32 text-center">{t('common.qty')}</th>
                    <th className="w-28 text-end">{t('sale.unitPrice')}</th>
                    <th className="w-28 text-end">{t('sale.lineTotal')}</th>
                    <th className="w-[92px]" />
                  </tr>
                </thead>
                <tbody>
                  {cart.lines.map((cl, i) => {
                    // Pricing answers for the cart as it was a moment ago: use a line only if it is still this item.
                    const p = L[i]?.itemId === cl.itemId && L[i]?.unitId === cl.unitId ? L[i] : undefined;
                    const known = p ?? cachedItem(cl.itemId);
                    const us = units[cl.itemId] ?? [];
                    const active = i === sel;
                    return (
                      <tr key={i} ref={(el) => { rowRefs.current[i] = el; }} className={`group ${active ? 'sel' : ''} [&>td]:py-1.5`} onClick={() => setSel(i)}>
                        <td className="relative text-center text-xs text-ink-400">
                          {active && <span className="absolute inset-y-1 start-0 w-[3px] rounded-full bg-brand-500" />}
                          <span className="num">{i + 1}</span>
                        </td>
                        <td className="max-w-0">
                          {/* One line per item so a long basket fits; the selected line shows its details. On a narrow
                              screen the marks go under the name: they may never squeeze it away. */}
                          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                            <bdi className="min-w-0 max-w-max flex-[1_1_7rem] truncate text-[14px] font-semibold text-ink-900" data-testid="line-name">{known ? name(known) : '…'}</bdi>
                            {!active && us.length > 1 && <span className="shrink-0 text-xs text-ink-500">{unitName(us.find((u) => u.id === cl.unitId) ?? us[0]!)}</span>}
                            {p && beyondStock(p) && <span className="min-w-0 rounded bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-800" title={t('sale.beyondStockHint')}>{t('sale.beyondStock', { qty: fmtQty(p.stockQtyE3, fmt) })}</span>}
                            {!active && p?.trackBatches && <span className="shrink-0"><ExpiryBadge expiryDate={p.expiryDate} compact /></span>}
                            {!active && p?.trackSerials && p.serials.length * 1000 !== p.baseQtyE3 && <span className="num shrink-0 rounded bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-800"><Icon name="hash" className="inline size-3" /> {t('track.count', { got: p.serials.length, need: fmtQty(p.baseQtyE3) })}</span>}
                          </div>
                          {active && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500" onClick={(e) => e.stopPropagation()}>
                              <span className="num">{known?.code}</span>
                              {us.length > 1 ? (
                                <select className="h-6 rounded border border-ink-200 bg-white px-1 text-xs text-ink-700" value={cl.unitId} onChange={(e) => updateLine(i, { unitId: e.target.value, priceOverrideE4: null })}>
                                  {us.map((u) => <option key={u.id} value={u.id}>{unitName(u)}</option>)}
                                </select>
                              ) : (
                                us[0] && <span>· {unitName(us[0])}</span>
                              )}
                              {p && <span className={p.stockQtyE3 < 0 ? 'font-semibold text-red-600' : ''}>· {t('sale.stock')} <span className="num">{fmtQty(p.stockQtyE3, fmt)}</span></span>}
                              {p?.trackBatches &&
                                (p.batches.length === 0 && !cl.batchNo ? (
                                  <span className="text-ink-400">{t('track.noBatch')}</span>
                                ) : (
                                  <>
                                    <select className="h-6 max-w-48 rounded border border-ink-200 bg-white px-1 text-xs text-ink-700" aria-label={t('track.batch')} value={cl.batchNo ?? ''} onChange={(e) => updateLine(i, { batchNo: e.target.value || null })}>
                                      <option value="">{t('track.batch')}: {p.batches[0]?.batchNo ?? '—'} ({t('track.firstToExpire')})</option>
                                      {p.batches.map((b) => <option key={b.batchNo} value={b.batchNo}>{`${b.batchNo} · ${expiryText(b.expiryDate) || '—'} · ${fmtQty(b.qtyE3, fmt)}`}</option>)}
                                    </select>
                                    <ExpiryBadge expiryDate={p.expiryDate} />
                                  </>
                                ))}
                              {p?.trackSerials && (
                                <button
                                  className={`flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 ${p.serials.length * 1000 === p.baseQtyE3 ? 'border-ink-200 bg-white text-ink-700' : 'border-amber-300 bg-amber-50 text-amber-800'}`}
                                  onClick={() => { setSel(i); setDialog('serials'); }}
                                >
                                  <Icon name="hash" className="size-3.5" />
                                  <span className="num">{t('track.count', { got: p.serials.length, need: fmtQty(p.baseQtyE3) })}</span>
                                  {p.serials.length > 0 && <span className="num truncate text-ink-500" dir="ltr">{p.serials.slice(0, 3).join(', ')}{p.serials.length > 3 ? '…' : ''}</span>}
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="mx-auto flex w-28 items-center rounded-lg border border-ink-200 bg-white" onClick={(e) => e.stopPropagation()}>
                            <button className="grid h-7 w-8 place-items-center text-ink-500 hover:text-ink-900 disabled:opacity-30" disabled={cl.qtyE3 <= 1000} onClick={() => stepQty(i, -1000)} aria-label="−"><Icon name="minus" /></button>
                            <QtyInput label={t('common.qty')} className="num h-7 w-0 flex-1 border-x border-ink-100 bg-transparent text-center text-[14px] font-semibold outline-none focus:bg-brand-50" value={cl.qtyE3} onFocus={() => setSel(i)} onEnter={focusSearch} onChange={(q) => updateLine(i, { qtyE3: q })} />
                            <button className="grid h-7 w-8 place-items-center text-ink-500 hover:text-ink-900" onClick={() => stepQty(i, 1000)} aria-label="+"><Icon name="plus" /></button>
                          </div>
                        </td>
                        <td className={`num text-end ${p?.overridden ? 'font-semibold text-amber-700' : 'text-ink-700'}`} onDoubleClick={() => { setSel(i); setDialog('price'); }}>
                          {p?.noPrice ? <button className="text-xs font-semibold text-red-600 hover:underline" onClick={() => { setSel(i); setDialog('price'); }}>{t('sale.noPrice')}</button> : p ? unitPrice(cart.currency, p.unitPriceE4, fmt) : ''}
                          {p && below(p) && (
                            <div className="mt-0.5 flex justify-end" title={belowTitle(p)}>
                              <span className="rounded bg-red-50 px-1.5 text-[11px] font-semibold text-red-600">{t('sale.belowCostChip')}</span>
                            </div>
                          )}
                        </td>
                        <td className="text-end">
                          <div className="num text-[14.5px] font-bold text-ink-900">{p && !p.noPrice ? money(p.totals.net, fmt) : ''}</div>
                          {p && p.totals.lineDiscount.minor > 0 && <div className="num text-xs font-medium text-emerald-700">−{money(p.totals.lineDiscount, fmt)}</div>}
                        </td>
                        <td>
                          <div className={`flex justify-end gap-0.5 transition ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                            <button className="btn btn-ghost btn-sm btn-icon" title={t('sale.lineDiscount')} onClick={(e) => { e.stopPropagation(); setSel(i); setDialog('lineDiscount'); }}><Icon name="percent" /></button>
                            <button className="btn btn-ghost btn-sm btn-icon" title={t('sale.priceOverride')} onClick={(e) => { e.stopPropagation(); setSel(i); setDialog('price'); }}><Icon name="tag" /></button>
                            <button className="btn btn-ghost btn-sm btn-icon hover:!bg-red-50 hover:!text-red-600" title={t('sale.removeLine')} onClick={(e) => { e.stopPropagation(); removeLine(i); }}><Icon name="trash" /></button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center gap-3 border-t border-ink-100 bg-ink-25 px-4 py-2 text-xs text-ink-500">
            <span>{t('sale.linesCount', { n: cart.lines.length })}</span>
            {levels.length > 1 && (
              <label className="flex items-center gap-1.5">
                <Icon name="tag" className="size-3.5" />
                <select className="h-7 rounded-md border border-ink-200 bg-white px-1.5 text-xs text-ink-700" value={cart.priceLevelId ?? ''} onChange={(e) => setCart({ ...cart, priceLevelId: e.target.value || null })}>
                  <option value="">{t('sale.defaultLevel')}</option>
                  {levels.map((l) => <option key={l.id} value={l.id}>{fmt.lang === 'en' ? l.nameEn : l.nameAr}</option>)}
                </select>
              </label>
            )}
            <span className="ms-auto hidden items-center gap-3 xl:flex">
              {[['↑↓', t('sale.select')], ['+ −', t('common.qty')], ['F9', t('sale.qty')], ['F11', t('sale.priceOverride')], ['Del', t('sale.removeLine')]].map(([k, l]) => <span key={k} className="flex items-center gap-1"><Kbd>{k}</Kbd>{l}</span>)}
            </span>
          </div>
        </div>
        {pricingError && <Callout tone="red">{pricingError}</Callout>}
        {!pricingError && unpriced && <Callout tone="red" icon="tag">{t('sale.noPriceHint', { name: name(unpriced) })}</Callout>}
        {!pricingError && missingSerials && <Callout tone="amber" icon="hash">{t('track.missing', { name: name(missingSerials) })}</Callout>}
        {!pricingError && firstBelow && (
          <div data-testid="below-cost-note">
            <Callout tone="amber" icon="alert">
              {belowNames.length === 1 ? t('sale.belowCostHint', { name: belowNames[0] }) : t('sale.belowCostHintMany', { names: belowNames.join(t('sale.nameSep')) })}
              {belowNames.length === 1 && belowBy(firstBelow) && <span className="ms-1.5 font-semibold">{belowBy(firstBelow)}</span>}
            </Callout>
          </div>
        )}
      </section>

      {/* Summary */}
      <aside className="flex w-[360px] shrink-0 flex-col gap-3">
        <div className="flex gap-2">
        <button className="card flex min-w-0 flex-1 items-center gap-3 p-3.5 text-start transition hover:border-ink-300" onClick={() => setDialog('party')}>
          <span className={`grid size-10 shrink-0 place-items-center rounded-full text-[14px] font-bold ${party ? 'bg-brand-100 text-brand-800' : 'bg-ink-100 text-ink-500'}`}>{party ? initials(party.nameAr) : <Icon name="user" className="size-5" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-ink-500">{t('sale.customer')}</span>
            <span className="block truncate text-[14.5px] font-bold text-ink-900">{party ? party.nameAr : t('sale.walkIn')}</span>
            {party && balanceText(party) && <span className="num block text-xs text-ink-500">{t('parties.balances')}: {balanceText(party)}</span>}
          </span>
          <Kbd>F3</Kbd>
        </button>
        {canAddCustomer && (
          <button className="card flex w-16 shrink-0 flex-col items-center justify-center gap-1 p-2 text-brand-700 transition hover:border-brand-300 hover:bg-brand-50" title={t('sale.newCustomer')} aria-label={t('sale.newCustomer')} onClick={() => setDialog('newCustomer')}>
            <Icon name="plus" className="size-5" />
            <span className="text-[10px] font-semibold text-ink-400">F4</span>
          </button>
        )}
        </div>

        <div className="card-flush">
          {/* Subtotal only when a discount or tax makes it differ from the total. */}
          {priced && (discounts > 0 || priced.totals.tax.minor > 0) && (
            <div className="space-y-2 px-5 pt-4 pb-3 text-[13.5px]">
              <Row label={t('sale.subtotal')} value={money(priced.totals.gross, fmt)} />
              {discounts > 0 && <Row label={t('sale.discounts')} value={`−${money({ currency: priced.currency, minor: discounts }, fmt)}`} tone="text-emerald-700" />}
              {priced.totals.tax.minor > 0 && <Row label={t('sale.tax')} value={money(priced.totals.tax, fmt)} />}
            </div>
          )}
          <div className="bg-ink-950 px-5 py-4 text-white">
            {lastSale && cart.lines.length === 0 ? (
              <div data-testid="last-sale">
                <div className="flex items-center justify-between gap-2 text-xs text-ink-400">
                  <span>{t('sale.lastSale', { number: lastSale.number })}</span>
                  <span className="flex gap-1">
                    <button className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-ink-300 hover:bg-white/10 hover:text-white" onClick={() => void act(() => call('print.document', { id: lastSale.id, format: 'receipt', copy: true }), t('common.done'))}><Icon name="printer" className="size-3.5" />{t('sale.reprint')}</button>
                    <button className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-ink-300 hover:bg-white/10 hover:text-white" onClick={() => setOpenDoc(lastSale.id)}><Icon name="file" className="size-3.5" />{t('sale.openInvoice')}</button>
                  </span>
                </div>
                {lastSale.change ? (
                  <>
                    <div className="mt-1 text-xs font-semibold text-emerald-300">{t('sale.change')}</div>
                    <div className="num text-start text-[38px] font-bold leading-tight tracking-tight text-emerald-300">{money(lastSale.change, fmt)}</div>
                  </>
                ) : (
                  <div className="mt-2 flex items-center gap-2 text-[17px] font-bold text-emerald-300"><Icon name="checkCircle" className="size-6" />{t('pay.settled')}</div>
                )}
                {lastSale.debt && <div className="num text-start text-[15px] text-ink-300">{t('pay.debt')}: {money(lastSale.debt, fmt)}</div>}
              </div>
            ) : (
              <>
                <div className="flex items-baseline justify-between text-xs text-ink-400">
                  <span>{t('sale.total')}</span>
                  {priced && <span>{t('header.rate')} <span className="num">{fmtRate(priced.rateE4, fmt)}</span></span>}
                </div>
                <div data-testid="sale-total" className="num mt-1 text-start text-[38px] font-bold leading-tight tracking-tight">{priced ? money(priced.totals.total, fmt) : money({ currency: cart.currency, minor: 0 }, fmt)}</div>
                <div className="num text-start text-[17px] text-ink-300">{priced ? money(priced.otherTotal, fmt) : ' '}</div>
              </>
            )}
          </div>
        </div>

        <button className="btn btn-primary h-16 rounded-xl text-[18px]" disabled={!canPay} onClick={() => setDialog('pay')}>
          <Icon name="banknote" className="!size-6" />
          {t('sale.pay')}
          <kbd className="ms-1 rounded border border-white/30 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">F12</kbd>
        </button>

        <div className="grid grid-cols-3 gap-2">
          <Action icon="percent" label={t('sale.invoiceDiscount')} k="F8" disabled={!cart.lines.length} onClick={() => setDialog('discount')} />
          <Action icon="pause" label={t('sale.park')} k="F5" disabled={!cart.lines.length} onClick={() => setDialog('park')} />
          <Action icon="inbox" label={t('sale.parked')} k="F6" badge={parkedCount} onClick={() => setDialog('parked')} />
          <Action icon="undo" label={t('sale.returns')} k="F7" onClick={() => setDialog('return')} />
          <Action icon="receipt" label={t('sale.recent')} onClick={() => setDialog('recent')} />
          <Action icon="eraser" label={t('sale.clear')} disabled={!cart.lines.length && !party} onClick={() => void askClear()} danger />
        </div>
        {cart.discount && <div className="flex justify-center"><Badge tone="green" icon="percent">{t('sale.invoiceDiscount')}: <span className="num">{cart.discount.kind === 'percent' ? fmtBps(cart.discount.bps) : money({ currency: cart.currency, minor: cart.discount.minor }, fmt)}</span></Badge></div>}
      </aside>

      {dialog === 'pay' && priced && (
        <PaymentDialog
          cart={cart}
          priced={priced}
          party={party}
          onParty={setCustomer}
          onClose={() => { setDialog(null); focusSearch(); }}
          onPosted={(r) => {
            toast(t('sale.posted', { number: r.number }) + (r.change ? ` — ${t('sale.change')}: ${money(r.change, fmt)}` : ''));
            if (r.printError) toast(t('sale.printFailed', { error: t(r.printError, { defaultValue: r.printError }) }), 'error');
            setDialog(null);
            clear();
            setLastSale({ id: r.id, number: r.number, change: r.change, debt: r.debt });
            void refresh();
          }}
        />
      )}
      {(dialog === 'party' || dialog === 'newCustomer') && <PartyPicker kind="customer" allowCreate startInCreate={dialog === 'newCustomer'} onClose={() => { setDialog(null); focusSearch(); }} onPick={pickParty} />}
      {dialog === 'parked' && (
        <ParkedDialog
          openId={cart.draftId ?? null}
          onClose={() => { setDialog(null); countParked(); focusSearch(); }}
          onResume={async (id) => {
            // The invoice being worked on waits with the others; it used to be thrown away (T82).
            const swapped = cart.lines.length > 0;
            if (swapped) await call('sales.park', { cart, label: null });
            const r = await call<{ cart: Cart; parkedRateE4: number; currentRateE4: number; rateChanged: boolean }>('sales.resume', { id });
            for (const l of r.cart.lines) { const d = await itemDetail(l.itemId); setUnits((u) => ({ ...u, [l.itemId]: d.units })); }
            const p = r.cart.partyId ? await call<PartyRow>('parties.get', { id: r.cart.partyId }).catch(() => null) : null;
            setCart(r.cart);
            setParty(p);
            setSel(0);
            setLastSale(null);
            if (swapped) toast(t('parkedDlg.swapped'), 'info');
            if (r.rateChanged) toast(t('sale.rateChanged', { old: fmtRate(r.parkedRateE4, fmt), new: fmtRate(r.currentRateE4, fmt) }), 'info');
            setDialog(null);
            countParked();
            focusSearch();
          }}
        />
      )}
      {dialog === 'park' && (
        <PromptDialog title={t('sale.park')} icon="pause" label={t('parkedDlg.label')} initial={party?.nameAr ?? ''} numeric={false} onClose={() => { setDialog(null); focusSearch(); }} onOk={(label) => void act(async () => { await call('sales.park', { cart, label: label || null }); clear(); setDialog(null); countParked(); }, t('common.saved'))} />
      )}
      {dialog === 'qty' && selLine && (
        <PromptDialog title={t('sale.qty')} label={t('common.qty')} initial={fmtQty(selLine.qtyE3)} onClose={() => { setDialog(null); focusSearch(); }} onOk={(v) => { const q = parseQty(v); if (q) updateLine(sel, { qtyE3: q }); setDialog(null); focusSearch(); }} />
      )}
      {dialog === 'price' && selLine && (
        <PriceDialog
          currency={cart.currency}
          rateE4={priced?.rateE4 ?? rate?.rateE4 ?? null}
          cartLine={selLine}
          line={L[sel] && L[sel].itemId === selLine.itemId && L[sel].unitId === selLine.unitId && priced?.currency === cart.currency ? L[sel] : undefined}
          onClose={() => { setDialog(null); focusSearch(); }}
          onApply={(e4) => { updateLine(sel, { priceOverrideE4: e4 }); setDialog(null); focusSearch(); }}
        />
      )}
      {(dialog === 'discount' || dialog === 'lineDiscount') && (
        <DiscountDialog
          title={dialog === 'discount' ? t('sale.invoiceDiscount') : t('sale.lineDiscount')}
          currency={cart.currency}
          onClose={() => { setDialog(null); focusSearch(); }}
          onOk={(d) => {
            if (dialog === 'discount') setCart({ ...cart, discount: d });
            else updateLine(sel, { discount: d });
            setDialog(null);
            focusSearch();
          }}
        />
      )}
      {dialog === 'serials' && selLine && (() => {
        const factor = (units[selLine.itemId] ?? []).find((u) => u.id === selLine.unitId)?.factorE3 ?? 1000;
        const p = L[sel];
        const base = Number((BigInt(selLine.qtyE3) * BigInt(factor)) / 1000n);
        return (
          <SerialDialog
            title={t('track.serialsTitle', { name: p ? name(p) : '' })}
            need={factor === 1000 ? null : Math.floor(base / 1000)}
            initial={selLine.serials ?? []}
            inStock={serialStock}
            onClose={() => { setDialog(null); focusSearch(); }}
            onOk={(list) => {
              updateLine(sel, factor === 1000 ? { serials: list, qtyE3: Math.max(1, list.length) * 1000 } : { serials: list });
              setDialog(null);
              focusSearch();
            }}
          />
        );
      })()}
      {dialog === 'return' && <ReturnDialog onClose={() => { setDialog(null); focusSearch(); }} />}
      {dialog === 'recent' && <RecentDialog onClose={() => { setDialog(null); focusSearch(); }} />}
      {dialog === 'quick' && <QuickItemsDialog items={quick.items} onSaved={quick.load} onClose={() => { setDialog(null); focusSearch(); }} />}
      {openDoc && <DocumentDialog documentId={openDoc} onClose={() => { setOpenDoc(null); focusSearch(); }} />}
    </div>
  );
}

function Action({ icon, label, k, onClick, disabled, danger, badge }: { icon: IconName; label: string; k?: string; onClick: () => void; disabled?: boolean; danger?: boolean; badge?: number }) {
  return (
    <button className={`btn relative h-[68px] flex-col gap-1 rounded-xl px-1 text-[12px] ${danger ? 'hover:!border-red-200 hover:!bg-red-50 hover:!text-red-700' : ''}`} disabled={disabled} onClick={onClick}>
      <Icon name={icon} className="!size-[18px] text-ink-500" />
      {!!badge && <span className="num absolute top-1.5 end-2 grid h-5 min-w-5 place-items-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-white" data-testid="action-badge">{badge}</span>}
      <span className="max-w-full truncate">{label}</span>
      {k && <span className="text-[10px] font-semibold text-ink-400">{k}</span>}
    </button>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-ink-500">{label}</span>
      <span className={`num font-semibold ${tone ?? 'text-ink-800'}`}>{value}</span>
    </div>
  );
}

export function PromptDialog({ title, label, initial, onOk, onClose, icon, hint, numeric = true }: { title: string; label: string; initial?: string; onOk: (v: string) => void; onClose: () => void; icon?: IconName; hint?: ReactNode; numeric?: boolean }) {
  const { t } = useTranslation();
  const [v, setV] = useState(initial ?? '');
  return (
    <Dialog title={title} icon={icon} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => onOk(v)}>{t('common.ok')}</button></>}>
      <Field label={label} hint={hint}>
        <input className={`input input-lg ${numeric ? 'num text-center text-xl font-semibold' : ''}`} autoFocus value={v} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onOk(v)} />
      </Field>
    </Dialog>
  );
}

function DiscountDialog({ title, currency, onOk, onClose }: { title: string; currency: 'USD' | 'SYP'; onOk: (d: Cart['discount']) => void; onClose: () => void }) {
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
    <Dialog title={title} icon="percent" subtitle={t('sale.discountHint')} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={ok}>{t('common.apply')}</button></>}>
      <Segmented className="mb-3 w-full" value={kind} onChange={setKind} options={[['percent', t('sale.percent')], ['amount', t('sale.fixed')]]} />
      <div className="relative">
        <input className="input input-lg num px-12 text-center text-xl font-semibold" autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} />
        <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm font-semibold text-ink-400">{kind === 'percent' ? '%' : currencyMark(currency)}</span>
      </div>
    </Dialog>
  );
}

function ParkedDialog({ openId, onResume, onClose }: { /** The parked invoice that is on the screen now, if one is. */ openId: string | null; onResume: (id: string) => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const withApproval = useWithApproval();
  const confirm = useConfirm();
  const [rows, setRows] = useState<{ id: string; label: string | null; partyName: string | null; updatedAt: number; lineCount: number; currency: string }[]>([]);
  const load = useCallback(() => void call<typeof rows>('sales.parked').then(setRows), []);
  useEffect(load, [load]);
  const nameOf = (r: (typeof rows)[number]) => r.label ?? r.partyName ?? t('parkedDlg.unnamed');
  return (
    <Dialog title={t('parkedDlg.title')} icon="inbox" onClose={onClose} size="md">
      {rows.length === 0 && <Empty icon="inbox" text={t('parkedDlg.empty')} />}
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-3 rounded-xl border border-ink-150 px-4 py-3">
            <span className="grid size-10 place-items-center rounded-xl bg-amber-50 text-amber-700"><Icon name="pause" /></span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold">{nameOf(r)}{r.partyName && r.partyName !== nameOf(r) && <span className="font-normal text-ink-500"> · {r.partyName}</span>}</div>
              <div className="flex gap-1.5 text-xs text-ink-500"><span>{t('parkedDlg.lines', { n: r.lineCount })}</span>·<span className="num">{r.currency}</span>·<span>{dateTime(r.updatedAt, fmt.lang)}</span></div>
            </div>
            <button className="btn btn-ghost btn-sm" disabled={r.id === openId} onClick={() => void act(async () => { if (!(await confirm({ title: t('parkedDlg.voidTitle'), body: t('parkedDlg.voidBody', { name: nameOf(r), n: r.lineCount }), confirmLabel: t('parkedDlg.void'), danger: true }))) return; await withApproval((tok) => call('sales.voidDraft', { id: r.id, approvalToken: tok.approvalToken ?? null })); load(); })}>{t('parkedDlg.void')}</button>
            {r.id === openId ? <Badge tone="green">{t('parkedDlg.openNow')}</Badge> : <button className="btn btn-primary btn-sm" onClick={() => void act(() => onResume(r.id))}>{t('parkedDlg.resume')}</button>}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function RecentDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const act = useAction();
  const [rows, setRows] = useState<{ id: string; number: string; type: string; docDate: number; currency: 'USD' | 'SYP'; total: number }[]>([]);
  useEffect(() => void call<typeof rows>('sales.recent').then(setRows), []);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  return (
    <>
    <Dialog title={t('sale.recent')} icon="receipt" onClose={onClose} wide subtitle={rows.length > 0 ? t('documents.view.hint') : undefined}>
      {rows.length === 0 ? <Empty icon="receipt" text={t('common.none')} /> : (
        <div className="card-flush">
          <table className="tbl">
            <thead><tr><th>{t('reports.col.number')}</th><th>{t('common.type')}</th><th>{t('common.date')}</th><th className="text-end">{t('common.total')}</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className="row-link"
                  title={t('documents.view.open')}
                  tabIndex={0}
                  onClick={() => setOpenDoc(r.id)}
                  onKeyDown={(e) => e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpenDoc(r.id))}
                >
                  <td className="num font-semibold text-brand-700">{r.number}</td>
                  <td><Badge tone={r.type === 'sales_return' ? 'amber' : 'neutral'}>{t(`documents.types.${r.type}`)}</Badge></td>
                  <td className="text-ink-500">{dateTime(r.docDate, fmt.lang)}</td>
                  <td className="num text-end font-semibold">{money({ currency: r.currency, minor: r.total }, fmt)}</td>
                  <td className="text-end"><button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); void act(() => call('print.document', { id: r.id, format: 'receipt', copy: true }), t('common.done')); }}><Icon name="printer" />{t('sale.reprint')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
    {openDoc && <DocumentDialog documentId={openDoc} onClose={() => setOpenDoc(null)} />}
    </>
  );
}

export { ApiError };
