import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { money, parseAmount, qty, unitPrice } from '../lib/format';
import { Callout, Dialog, Empty, Field, Kbd, MoneyInput, initials, useErrorText } from './ui';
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

/** Search box with keyboard-navigable results. Enter on an exact barcode picks immediately. */
export function ItemSearch({ onPick, onNotFound, placeholder, autoFocus, priceLevelId, inputRef, size = 'md', shortcut }: { onPick: (hit: { itemId: string; unitId?: string }) => void; onNotFound?: (text: string) => void; placeholder: string; autoFocus?: boolean; priceLevelId?: string | null; inputRef?: React.RefObject<HTMLInputElement | null>; size?: 'md' | 'lg'; shortcut?: string }) {
  const { t } = useTranslation();
  const { fmt } = useApp();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ItemHit[]>([]);
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  /** The text of a scan that matched nothing: the box stays red until it changes. */
  const [missing, setMissing] = useState<string | null>(null);
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    const h = setTimeout(() => {
      void call<ItemHit[]>('catalog.search', { query: q, limit: 30, priceLevelId: priceLevelId ?? null }).then((r) => {
        setHits(r);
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

  // Scanners type very fast: take the text and clear the box at once, then process scans
  // strictly in order so no scan is lost or reordered while a lookup is still running.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const enter = () => {
    const text = q.trim();
    if (!text) return;
    const highlighted = hits[sel];
    setQ('');
    setHits([]);
    setOpen(false);
    queue.current = queue.current.then(async () => {
      const exact = await call<{ itemId: string; unitId: string }[]>('catalog.barcode', { code: text });
      if (exact.length === 1 && exact[0]) onPick(exact[0]);
      else if (highlighted) onPick({ itemId: highlighted.id });
      else {
        // Nothing matched: give the text back (selected, so the next scan replaces it) and say so.
        setQ(text);
        setMissing(text);
        onNotFound?.(text);
        setTimeout(() => ref.current?.select(), 0);
      }
    }).catch(() => undefined);
  };

  const lg = size === 'lg';
  const notFound = missing !== null && missing === q && hits.length === 0;
  return (
    <div className="relative">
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

const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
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
  const [sel, setSel] = useState(0);
  const [creating, setCreating] = useState<{ name: string; phone: string } | null>(canCreate && startInCreate ? { name: '', phone: '' } : null);
  useEffect(() => {
    const h = setTimeout(() => void call<PartyRow[]>('parties.list', { query: q, kind, limit: 50 }).then((r) => { setRows(r); setSel(0); }), 100);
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
              if (rows[sel]) onPick(rows[sel]);
              else if (createRow) startCreate();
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
  const [same, setSame] = useState<PartyRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Warn when the phone number already belongs to a customer, so the same person is not added twice.
  useEffect(() => {
    if (latinDigits(phone).replace(/\D/g, '').length < 6) return setSame(null);
    const h = setTimeout(() => void call<PartyRow[]>('parties.list', { query: phone, kind: 'customer', limit: 1 }).then((r) => setSame(r[0] ?? null)), 200);
    return () => clearTimeout(h);
  }, [phone]);

  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const creditLimitUsd = limit.trim() ? (parseAmount(limit, 'USD', fmt)?.minor ?? null) : null;
      onSaved(await call<PartyRow>('parties.quickAdd', { nameAr: name.trim(), phone: phone.trim() || null, creditLimitUsd }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const enter = (e: React.KeyboardEvent) => e.key === 'Enter' && void save();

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
          <button className="btn btn-primary min-w-40" disabled={!name.trim() || busy} onClick={() => void save()}><Icon name="check" />{t('parties.saveAndSelect')}<kbd className="ms-1 rounded border border-white/30 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">Enter</kbd></button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('common.name')}><input className="input input-lg" autoFocus={!initial.name} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={enter} /></Field>
        <Field label={t('parties.phone')}><input className="input input-lg num" autoFocus={!!initial.name} inputMode="tel" placeholder={t('common.optional')} value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={enter} /></Field>
        {can('party.edit') && <Field label={t('parties.creditLimit')}><MoneyInput currency="USD" placeholder={t('common.optional')} value={limit} onChange={setLimit} onKeyDown={enter} /></Field>}
        {same && (
          <Callout tone="amber">
            <div className="flex items-center gap-3">
              <span className="flex-1">{t('parties.samePhone')}: <b>{same.nameAr}</b> <span className="num">({same.code})</span></span>
              <button className="btn btn-sm" onClick={() => onPickExisting(same)}>{t('parties.useExisting')}</button>
            </div>
          </Callout>
        )}
        {error && <Callout tone="red">{error}</Callout>}
      </div>
    </Dialog>
  );
}
