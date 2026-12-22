import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { phoneKey } from '@azizpos/core';
import { ApiError, call } from '../api';
import { useApp } from '../state';
import { money, parseAmount, qty, unitPrice } from '../lib/format';
import { Badge, Callout, Dialog, Empty, Field, Kbd, MoneyInput, initials, useErrorText } from './ui';
import { Icon } from './icons';

export interface ItemHit {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  active: boolean;
  stockQtyE3: number;
  minQtyE3: number | null;
  basePrice: { currency: 'USD' | 'SYP'; priceE4: number } | null;
}

export interface ItemDetail {
  item: { id: string; code: string; nameAr: string; nameEn: string | null; categoryId: string | null; taxBps: number; minQtyE3: number | null; maxQtyE3: number | null; active: boolean; trackBatches: boolean; trackSerials: boolean; notes: string | null };
  units: { id: string; nameAr: string; nameEn: string | null; factorE3: number; isBase: boolean; barcodes: string[] }[];
  prices: { id: string; unitId: string; priceLevelId: string; currency: 'USD' | 'SYP'; priceE4: number }[];
  stockQtyE3: number;
}

const unitCache = new Map<string, ItemDetail>();
export async function itemDetail(id: string, fresh = false): Promise<ItemDetail> {
  if (!fresh && unitCache.has(id)) return unitCache.get(id) as ItemDetail;
  const d = await call<ItemDetail>('catalog.get', { id });
  unitCache.set(id, d);
  return d;
}
export const forgetItem = (id: string) => unitCache.delete(id);
/** The item as last loaded, if it was: a cart line shows its name from here when pricing fails. */
export const cachedItem = (id: string): ItemDetail['item'] | null => unitCache.get(id)?.item ?? null;

/**
 * Search box with keyboard-navigable results. Enter on an exact barcode picks immediately.
 * With `onCreate`, the results end in "Add … as a new item", and Enter again on a scan that found
 * nothing (text unchanged) adds it too: scanning an unknown barcode twice opens the new item (T69).
 */
export function ItemSearch({ onPick, onNotFound, onCreate, placeholder, autoFocus, priceLevelId, inputRef, scanRef, size = 'md', shortcut }: { /** Filled with the function that takes a scan made while something else had the focus (T81). */ scanRef?: React.RefObject<((code: string) => void) | null>; onPick: (hit: { itemId: string; unitId?: string }) => void; onNotFound?: (text: string) => void; onCreate?: (text: string) => void; placeholder: string; autoFocus?: boolean; priceLevelId?: string | null; inputRef?: React.RefObject<HTMLInputElement | null>; size?: 'md' | 'lg'; shortcut?: string }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ItemHit[]>([]);
  /** The text the shown hits answer; until the search for `q` answers (120 ms) they belong to an older one. */
  const [hitsFor, setHitsFor] = useState('');
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  /** The text of a scan that matched nothing: the box stays red until it changes. */
  const [missing, setMissing] = useState<string | null>(null);
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;
  const search = (query: string) => call<ItemHit[]>('catalog.search', { query, limit: 30, priceLevelId: priceLevelId ?? null });

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      setHitsFor(q);
      return;
    }
    const h = setTimeout(() => {
      void search(q).then((r) => {
        setHits(r);
        setHitsFor(q);
        setSel(0);
        setOpen(true);
      });
    }, 120);
    return () => clearTimeout(h);
  }, [q, priceLevelId]);

  const pick = (h: ItemHit) => {
    onPick({ itemId: h.id });
    setQ('');
    setHits([]);
    setOpen(false);
  };

  const create = (text: string) => {
    setQ('');
    setHits([]);
    setOpen(false);
    setMissing(null);
    onCreate?.(text);
  };

  // Scanners type very fast: take the text and clear the box at once, then process scans
  // strictly in order so no scan is lost or reordered while a lookup is still running.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Enter right after typing, before the search for the text answers, must not act on the older list
  // still on screen: then the text is searched in the queue, after the exact barcode, and decides.
  const enter = () => {
    const typed = q;
    const text = typed.trim();
    if (!text) return;
    const shown = hitsFor === typed ? hits : null;
    const again = !!onCreate && missing === typed; // Enter again on a text that found nothing adds it (T69)
    if (again && shown?.length === 0) return create(text);
    setQ('');
    setHits([]);
    setOpen(false);
    queue.current = queue.current.then(async () => {
      const exact = await call<{ itemId: string; unitId: string }[]>('catalog.barcode', { code: text });
      if (exact.length === 1 && exact[0]) return onPick(exact[0]);
      const hit = shown ? shown[sel] : (await search(typed))[0];
      if (hit) onPick({ itemId: hit.id });
      else if (again) {
        setMissing(null);
        onCreate?.(text);
      } else {
        // Nothing matched: give the text back (selected, so the next scan replaces it) and say so.
        setQ(text);
        setMissing(text);
        onNotFound?.(text);
        setTimeout(() => ref.current?.select(), 0);
      }
    }).catch(() => undefined);
  };

  // A scan caught elsewhere on the screen: only an exact barcode or item code will do, never a near match.
  // One that finds nothing (or two items) ends up in this box, in red (or with the list to choose from).
  const scan = (code: string) => {
    setQ('');
    setHits([]);
    setOpen(false);
    queue.current = queue.current.then(async () => {
      const exact = await call<{ itemId: string; unitId: string }[]>('catalog.barcode', { code });
      if (exact.length === 1 && exact[0]) return onPick(exact[0]);
      setQ(code);
      if (exact.length === 0) {
        setMissing(code);
        onNotFound?.(code);
      }
      setTimeout(() => {
        ref.current?.focus();
        ref.current?.select();
      }, 0);
    }).catch(() => undefined);
  };
  useLayoutEffect(() => {
    if (scanRef) scanRef.current = scan;
  });

  const lg = size === 'lg';
  const notFound = missing !== null && missing === q && hits.length === 0;
  return (
    <div className="relative" data-scan-native>
      <Icon name={lg ? 'scan' : 'search'} className={`pointer-events-none absolute inset-y-0 my-auto text-ink-400 ${lg ? 'start-4 size-5' : 'start-3 size-4'}`} />
      <input
        ref={ref}
        className={`input ${lg ? 'input-lg ps-12 pe-14 text-[15px]' : 'ps-9'} ${notFound ? '!border-red-400 !ring-red-500/15 !outline-red-400' : ''}`}
        aria-invalid={notFound}
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            enter();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSel((s) => Math.min(s + 1, hits.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((s) => Math.max(s - 1, 0));
          } else if (e.key === 'Escape') {
            setQ('');
            setOpen(false);
          }
        }}
      />
      {shortcut && <Kbd className="pointer-events-none absolute inset-y-0 end-4 my-auto">{shortcut}</Kbd>}
      {open && q.trim().length >= 2 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-[22rem] animate-pop-in overflow-auto rounded-xl border border-ink-150 bg-white p-1.5 shadow-pop">
          {hits.length === 0 && <div className={`px-3 py-6 text-center text-[13px] ${notFound ? 'font-semibold text-red-600' : 'text-ink-500'}`}>{notFound ? t('sale.codeNotFound', { code: q }) : t('sale.notFound')}</div>}
          {hits.map((h, i) => (
            <button key={h.id} onMouseDown={() => pick(h)} onMouseEnter={() => setSel(i)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start ${i === sel ? 'bg-brand-50' : ''}`}>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-500"><Icon name="box" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-ink-900">{fmt.lang === 'en' && h.nameEn ? h.nameEn : h.nameAr}</span>
                <span className="block text-xs text-ink-500"><span className="num">{h.code}</span> · {t('sale.stock')} <span className={`num ${h.stockQtyE3 <= 0 ? 'font-semibold text-red-600' : ''}`}>{qty(h.stockQtyE3, fmt)}</span></span>
              </span>
              {h.basePrice && <span className="num shrink-0 text-[14px] font-bold text-ink-900">{unitPrice(h.basePrice.currency, h.basePrice.priceE4, fmt)}</span>}
              {i === sel && <Kbd>↵</Kbd>}
            </button>
          ))}
          {onCreate && (
            <button onMouseDown={() => create(q.trim())} className={`mt-1 flex w-full items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-start ${notFound ? 'border-brand-300 bg-brand-50' : 'border-ink-200 hover:bg-ink-50'}`}>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-600 text-white"><Icon name="plus" /></span>
              <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-brand-800">{t('purchases.addAsNew', { text: q.trim() })}</span>
              {notFound && <Kbd>↵</Kbd>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export interface PartyRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  kind: 'customer' | 'supplier' | 'both';
  phone: string | null;
  creditLimitUsd: number | null;
  active?: boolean;
  balances: { currency: 'USD' | 'SYP'; ledger: 'receivable' | 'payable'; amount: number; usd: number }[];
}

/** Net balance of a party in one currency (journal sums: positive = they owe us, negative = we owe them). */
export const partyBalance = (p: PartyRow, c: 'USD' | 'SYP') => p.balances.filter((b) => b.currency === c).reduce((a, b) => a + b.amount, 0);

/** Non-zero balances of a party, as short text ("$12.00 · ل.س 3,000"). */
export function useBalanceText() {
  const { fmt } = useApp();
  return (p: PartyRow) =>
    (['USD', 'SYP'] as const)
      .map((c) => ({ c, v: partyBalance(p, c) }))
      .filter((x) => x.v !== 0)
      .map((x) => money({ currency: x.c, minor: x.v }, fmt))
      .join(' · ');
}

/**
 * The customer who already has the number being typed, looked up a moment after typing stops
 * (one customer per number, DECISIONS T64). `check()` looks up at once, for Enter pressed before the
 * delayed lookup has answered.
 */
export function usePhoneLookup(phone: string) {
  const key = phoneKey(phone);
  const [found, setFound] = useState<{ key: string; matches: PartyRow[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const h = setTimeout(() => void call<PartyRow[]>('parties.byPhone', { phone }).then((r) => live && setFound({ key, matches: r })).catch(() => undefined), 150);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [key]);
  const settled = key !== null && found?.key === key;
  const check = async (): Promise<PartyRow | null> => {
    if (!key) return null;
    const r = await call<PartyRow[]>('parties.byPhone', { phone });
    setFound({ key, matches: r });
    return r[0] ?? null;
  };
  return { key, settled, match: settled ? (found?.matches[0] ?? null) : null, check };
}

/** "This number already belongs to…": the existing customer, with the button that uses them. */
export function PhoneMatch({ party, onUse, enterKey }: { party: PartyRow; onUse: () => void; enterKey?: boolean }) {
  const { t } = useTranslation();
  const balance = useBalanceText();
  return (
    <div data-testid="phone-match" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-900"><Icon name="phone" className="size-3.5" />{t('phoneLookup.taken')}</div>
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-100 text-[13px] font-bold text-brand-800">{initials(party.nameAr)}</span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[14.5px] font-bold text-ink-900">{party.nameAr}</span>
            {party.active === false && <Badge>{t('phoneLookup.inactive')}</Badge>}
          </span>
          <span className="block text-xs text-ink-600">
            <span className="num">{party.code}</span>
            {party.phone && <> · <bdi className="num">{party.phone}</bdi></>}
            {balance(party) && <> · {t('parties.balances')}: <span className="num">{balance(party)}</span></>}
          </span>
        </span>
        <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={onUse}>
          <Icon name="check" />
          {t('phoneLookup.useThis')}
          {enterKey && <kbd className="ms-1 rounded border border-white/30 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">↵</kbd>}
        </button>
      </div>
    </div>
  );
}

export const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
/** Text typed or scanned into an item search that is a barcode rather than a name: no spaces, 4+ digits. */
export const looksLikeBarcode = (s: string) => /^[0-9A-Za-z-]+$/.test(latinDigits(s.trim())) && (latinDigits(s).match(/\d/g)?.length ?? 0) >= 4;
const looksLikePhone = (s: string) => /^[\d\s+()-]+$/.test(latinDigits(s.trim())) && /\d{3}/.test(latinDigits(s).replace(/\D/g, ''));

/**
 * Choose a customer or supplier. With `allowCreate`, a name or phone that matches nobody can be
 * turned into a new customer on the spot (Enter on the last row, or F4), without leaving the till.
 */
export function PartyPicker({ kind, onPick, onClose, allowCreate, startInCreate }: { kind: 'customer' | 'supplier' | null; onPick: (p: PartyRow | null) => void; onClose: () => void; allowCreate?: boolean; startInCreate?: boolean }) {
  const { t } = useTranslation();
  const { can } = useApp();
  const balance = useBalanceText();
  const canCreate = !!allowCreate && (can('party.create') || can('party.edit'));
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<PartyRow[]>([]);
  /** The search the shown rows answer; until the one for `q` arrives they belong to an older one. */
  const [rowsFor, setRowsFor] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const [creating, setCreating] = useState<{ name: string; phone: string } | null>(canCreate && startInCreate ? { name: '', phone: '' } : null);
  const search = (query: string) => call<PartyRow[]>('parties.list', { query, kind, limit: 50 });
  useEffect(() => {
    const h = setTimeout(() => void search(q).then((r) => { setRows(r); setRowsFor(q); setSel(0); }), 100);
    return () => clearTimeout(h);
  }, [q, kind]);

  const createRow = canCreate && q.trim() !== '';
  const startCreate = () => setCreating(looksLikePhone(q) ? { name: '', phone: q.trim() } : { name: q.trim(), phone: '' });
  const last = rows.length - (createRow ? 0 : 1);

  if (creating) {
    return <QuickCustomer initial={creating} onSaved={onPick} onPickExisting={onPick} onBack={startInCreate ? onClose : () => setCreating(null)} onClose={onClose} />;
  }

  return (
    <Dialog
      title={kind === 'supplier' ? t('purchases.supplier') : kind === 'customer' ? t('sale.customer') : t('common.party')}
      icon="users"
      onClose={onClose}
      size="md"
      footer={canCreate ? <><span className="me-auto text-xs text-ink-500">{t('parties.quickHint')}</span><button className="btn" onClick={startCreate}><Icon name="plus" />{t('sale.newCustomer')}<Kbd>F4</Kbd></button></> : undefined}
    >
      <div className="relative mb-3">
        <Icon name="search" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-400" />
        <input
          className="input ps-9"
          autoFocus
          placeholder={t('parties.searchPlaceholder')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, last)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            if (e.key === 'F4' && canCreate) { e.preventDefault(); startCreate(); }
            if (e.key === 'Enter') {
              // Enter right after typing, before the search for it answers, must not pick a row of the
              // older list still on screen: search now and act on what this name finds.
              const typed = q;
              const act = (list: readonly PartyRow[], i: number) => {
                if (list[i]) onPick(list[i]);
                else if (createRow) startCreate();
              };
              if (rowsFor === typed) act(rows, sel);
              else void search(typed).then((r) => act(r, 0));
            }
          }}
        />
      </div>
      <div className="-mx-1 max-h-[26rem] overflow-auto px-1">
        {kind === 'customer' && !q && (
          <button className="mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start text-[13.5px] text-ink-600 hover:bg-ink-50" onClick={() => onPick(null)}>
            <span className="grid size-9 place-items-center rounded-full bg-ink-100 text-ink-500"><Icon name="user" /></span>
            {t('sale.noCustomer')}
          </button>
        )}
        {rows.length === 0 && !createRow && <Empty text={t('common.none')} icon="users" />}
        {rows.map((p, i) => (
          <button key={p.id} onClick={() => onPick(p)} onMouseEnter={() => setSel(i)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start ${i === sel ? 'bg-brand-50' : ''}`}>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-100 text-[13px] font-bold text-brand-800">{initials(p.nameAr)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold text-ink-900">{p.nameAr}</span>
              <span className="block text-xs text-ink-500"><span className="num">{p.code}</span>{p.phone ? <> · <span className="num">{p.phone}</span></> : null}</span>
            </span>
            {balance(p) && <span className="num shrink-0 text-[13px] font-semibold text-ink-700">{balance(p)}</span>}
          </button>
        ))}
        {createRow && (
          <button onClick={startCreate} onMouseEnter={() => setSel(rows.length)} className={`mt-1 flex w-full items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-start ${sel === rows.length ? 'border-brand-300 bg-brand-50' : 'border-ink-200'}`}>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-600 text-white"><Icon name="plus" /></span>
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-brand-800">{looksLikePhone(q) ? t('parties.addPhoneAsNew', { phone: q.trim() }) : t('parties.addAsNew', { name: q.trim() })}</span>
            {sel === rows.length && <Kbd>↵</Kbd>}
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** The short "new customer" form used at the till: name and phone; Enter saves and selects. */
function QuickCustomer({ initial, onSaved, onPickExisting, onBack, onClose }: { initial: { name: string; phone: string }; onSaved: (p: PartyRow) => void; onPickExisting: (p: PartyRow) => void; onBack: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, fmt } = useApp();
  const errText = useErrorText();
  const [name, setName] = useState(initial.name);
  const [phone, setPhone] = useState(initial.phone);
  const [limit, setLimit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One customer per phone number: a number that is taken can only be used, not added again.
  const lookup = usePhoneLookup(phone);
  const same = lookup.match;

  const save = async () => {
    if (!name.trim() || busy || same) return;
    setBusy(true);
    setError(null);
    try {
      if (await lookup.check()) return;
      const creditLimitUsd = limit.trim() ? (parseAmount(limit, 'USD', fmt)?.minor ?? null) : null;
      onSaved(await call<PartyRow>('parties.quickAdd', { nameAr: name.trim(), phone: phone.trim() || null, creditLimitUsd }));
    } catch (e) {
      // Another till's customer with this number arrived by sync after the check: show them.
      if (!(e instanceof ApiError && e.code === 'errors.party_phone_taken' && (await lookup.check().catch(() => null)))) setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    if (same) onPickExisting(same);
    else void save();
  };

  return (
    <Dialog
      title={t('sale.newCustomer')}
      subtitle={t('parties.quickHint')}
      icon="user"
      onClose={onClose}
      size="md"
      footer={
        <>
          <button className="btn me-auto" onClick={onBack}>{t('common.back')}</button>
          <button className="btn btn-primary min-w-40" disabled={!name.trim() || busy || !!same} onClick={() => void save()}><Icon name="check" />{t('parties.saveAndSelect')}<kbd className="ms-1 rounded border border-white/30 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">Enter</kbd></button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('common.name')}><input className="input input-lg" autoFocus={!initial.name} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={enter} /></Field>
        <Field label={t('parties.phone')}><input className="input input-lg num" autoFocus={!!initial.name} inputMode="tel" placeholder={t('common.optional')} value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={enter} /></Field>
        {can('party.edit') && <Field label={t('parties.creditLimit')}><MoneyInput currency="USD" placeholder={t('common.optional')} value={limit} onChange={setLimit} onKeyDown={enter} /></Field>}
        {same && <PhoneMatch party={same} onUse={() => onPickExisting(same)} enterKey />}
        {error && <Callout tone="red">{error}</Callout>}
      </div>
    </Dialog>
  );
}
