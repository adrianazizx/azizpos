import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, call, isPermissionError } from '../api';
import i18n from '../i18n';
import { Icon, type IconName } from './icons';

/* ---------------- Dialog ---------------- */

const SIZES = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-6xl' } as const;

/** Open dialogs, innermost last. Escape closes only the innermost one (dialogs can open on top of dialogs). */
const openDialogs: symbol[] = [];

/** True while any dialog is open: screen shortcuts (Delete, F-keys…) must not act behind it. */
export const isDialogOpen = () => openDialogs.length > 0;
/** How many are open: 1 = only the screen's own dialog, more = something on top of it (an approval, a question). */
export const openDialogCount = () => openDialogs.length;

/**
 * A window over the screen. Once something was typed in it, a click beside it no longer closes it
 * (DECISIONS T82): a stray click threw away a whole new item. With `askBeforeClose` (long forms) Escape and
 * the ✕ ask first too.
 */
export function Dialog({ title, subtitle, icon, onClose, children, wide, size, footer, askBeforeClose }: { title: string; subtitle?: ReactNode; icon?: IconName; onClose: () => void; children: ReactNode; wide?: boolean | 'xl'; size?: keyof typeof SIZES; footer?: ReactNode; askBeforeClose?: boolean }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const touched = useRef(false);
  const dismiss = () => {
    if (!askBeforeClose || !touched.current) return onClose();
    void confirm({ title: t('discard.title'), body: t('discard.body'), confirmLabel: t('discard.confirm'), danger: true }).then((yes) => yes && onClose());
  };
  const close = useRef(dismiss);
  // Layout effects run inside the commit, before the browser can deliver another key; plain effects run only
  // after paint, and a key pressed in between would still count a dialog that is gone, or miss one now open (T65).
  useLayoutEffect(() => {
    close.current = dismiss;
  });
  useLayoutEffect(() => {
    const me = Symbol('dialog');
    openDialogs.push(me);
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openDialogs[openDialogs.length - 1] === me) {
        e.stopPropagation();
        close.current();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => {
      window.removeEventListener('keydown', k, true);
      openDialogs.splice(openDialogs.indexOf(me), 1);
    };
  }, []);
  const width = SIZES[size ?? (wide === 'xl' ? 'xl' : wide ? 'lg' : 'sm')];
  return (
    <div className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-ink-950/45 p-6 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && !touched.current && onClose()}>
      <div role="dialog" aria-label={title} onInput={() => { touched.current = true; }} className={`flex max-h-[92vh] w-full animate-pop-in flex-col rounded-2xl bg-white shadow-pop ${width}`}>
        <div className="flex items-start gap-3 px-5 pt-5 pb-4">
          {icon && <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon name={icon} className="size-[18px]" /></span>}
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-bold leading-tight text-ink-900">{title}</h2>
            {subtitle && <div className="mt-1 text-[13px] text-ink-500">{subtitle}</div>}
          </div>
          <button className="btn btn-ghost btn-icon -me-2 -mt-1" onClick={dismiss} aria-label={t('common.close')}><Icon name="x" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-5 pb-5">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 rounded-b-2xl border-t border-ink-100 bg-ink-25 px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------------- Form pieces ---------------- */

export function Field({ label, children, className, hint }: { label: string; children: ReactNode; className?: string; hint?: ReactNode }) {
  return (
    <label className={`block ${className ?? ''}`}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13.5px] text-ink-800">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 cursor-pointer accent-brand-600" />
      <span>
        {label}
        {hint && <span className="block text-xs text-ink-500">{hint}</span>}
      </span>
    </label>
  );
}

/** A small inline choice: currencies, kinds, modes. */
export function Segmented<T extends string>({ value, onChange, options, size = 'md', className, label }: { value: T; onChange: (v: T) => void; options: [T, ReactNode][]; size?: 'sm' | 'md' | 'lg'; className?: string; label?: string }) {
  const h = size === 'sm' ? 'h-7 text-xs' : size === 'lg' ? 'h-11 text-[15px]' : 'h-9 text-[13px]';
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex shrink-0 gap-0.5 rounded-lg bg-ink-100 p-0.5 ${className ?? ''}`}>
      {options.map(([k, l]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 font-semibold transition ${h} ${value === k ? 'bg-white text-ink-900 shadow-[0_1px_2px_rgb(14_20_17/0.12)]' : 'text-ink-500 hover:text-ink-800'}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: [T, string][] }) {
  return (
    <div role="tablist" className="mb-5 flex flex-wrap gap-1 border-b border-ink-150">
      {tabs.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)} className={`-mb-px border-b-2 px-3.5 pt-1 pb-2.5 text-[13.5px] font-semibold transition ${value === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** A vertical list of sections (used where a screen has many tabs). */
export function SideNav<T extends string>({ value, onChange, groups }: { value: T; onChange: (v: T) => void; groups: { title?: string; items: { key: T; label: string; icon: IconName; hint?: string }[] }[] }) {
  return (
    <nav className="flex flex-col gap-4">
      {groups.map((g, gi) => (
        <div key={gi}>
          {g.title && <div className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-ink-400">{g.title}</div>}
          <div className="flex flex-col gap-0.5">
            {g.items.map((it) => (
              <button key={it.key} onClick={() => onChange(it.key)} className={`flex items-center gap-3 rounded-lg px-3 py-2 text-start transition ${value === it.key ? 'bg-white text-ink-900 shadow-card ring-1 ring-ink-150' : 'text-ink-600 hover:bg-white/70 hover:text-ink-900'}`}>
                <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${value === it.key ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-500'}`}><Icon name={it.icon} /></span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold">{it.label}</span>
                  {it.hint && <span className="block truncate text-xs text-ink-500">{it.hint}</span>}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

/** A button that looks like a field and opens a picker (customer, supplier, item…). */
export function PickerButton({ value, placeholder, onClick, icon = 'search', label }: { value: string | null | undefined; placeholder: string; onClick: () => void; icon?: IconName; label?: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="input flex items-center gap-2 text-start">
      <Icon name={icon} className="size-4 text-ink-400" />
      <span className={`min-w-0 flex-1 truncate ${value ? 'text-ink-900' : 'text-ink-400'}`}>{value || placeholder}</span>
      <Icon name="chevronDown" className="size-4 text-ink-400" />
    </button>
  );
}

/** Text input with a currency mark at its end. */
export function MoneyInput({ currency, value, onChange, className, size = 'md', ...rest }: { currency: 'USD' | 'SYP'; value: string; onChange: (v: string) => void; className?: string; size?: 'md' | 'lg'; ref?: React.Ref<HTMLInputElement> } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'size'>) {
  // Amounts read left to right ("12.50 $"), so the mark sits at the physical right in both languages.
  return (
    <div className={`relative ${className ?? ''}`}>
      <input {...rest} className={`input num pr-14 text-right ${size === 'lg' ? 'input-lg text-xl font-semibold' : ''}`} value={value} onChange={(e) => onChange(e.target.value)} />
      <span className={`pointer-events-none absolute inset-y-0 right-3.5 flex items-center font-semibold text-ink-400 ${size === 'lg' ? 'text-sm' : 'text-xs'}`}>{currencyMark(currency)}</span>
    </div>
  );
}

export const currencyMark = (c: 'USD' | 'SYP') => (c === 'USD' ? '$' : i18n.language === 'en' ? 'SYP' : 'ل.س');

export function SearchInput({ value, onChange, placeholder, autoFocus, className, onKeyDown }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean; className?: string; onKeyDown?: (e: ReactKeyboardEvent<HTMLInputElement>) => void }) {
  return (
    <div className={`relative ${className ?? 'w-80'}`}>
      <Icon name="search" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-400" />
      <input className="input ps-9" placeholder={placeholder} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
      {value && <button className="absolute inset-y-0 end-2 my-auto grid size-6 place-items-center rounded text-ink-400 hover:bg-ink-100 hover:text-ink-700" onClick={() => onChange('')} aria-label="clear"><Icon name="x" className="size-3.5" /></button>}
    </div>
  );
}

/* ---------------- Display pieces ---------------- */

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={`kbd ${className ?? ''}`}>{children}</kbd>;
}

const TONES = {
  neutral: 'bg-ink-100 text-ink-600',
  brand: 'bg-brand-50 text-brand-700',
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-800',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-sky-50 text-sky-700',
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'neutral', children, icon, dot }: { tone?: Tone; children: ReactNode; icon?: IconName; dot?: boolean }) {
  return (
    <span className={`badge ${TONES[tone]}`}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {icon && <Icon name={icon} className="size-3.5" />}
      {children}
    </span>
  );
}

export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'default' | 'good' | 'bad' | 'brand'; icon?: IconName }) {
  const color = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-700' : tone === 'brand' ? 'text-brand-700' : 'text-ink-900';
  return (
    <div className="rounded-xl border border-ink-150 bg-white px-4 py-3.5 shadow-card">
      <div className="flex items-center gap-2 text-xs font-semibold text-ink-500">
        {icon && <Icon name={icon} className="size-3.5" />}
        {label}
      </div>
      <div className={`num mt-1.5 text-start text-xl font-bold ${color}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-500">{sub}</div>}
    </div>
  );
}

export interface SortState<K extends string> {
  readonly key: K;
  readonly desc: boolean;
}

/**
 * A table header that sorts by its column; clicking it again reverses the order. In an end-aligned
 * (number) column the arrow goes before the label, so the label lines up with the numbers under it.
 * The label sets the baseline (`items-baseline`; the arrow is centred on its own), or the reversed
 * row would take it from the arrow and lift this header above its neighbours. A label that wraps
 * follows the column's alignment instead of the button's centring.
 */
export function SortTh<K extends string>({ k, sort, onSort, children, className }: { k: K; sort: SortState<K> | null; onSort: (s: SortState<K>) => void; children: ReactNode; className?: string }) {
  const on = sort?.key === k;
  const end = className?.split(' ').includes('text-end') ?? false;
  return (
    <th className={className} aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : undefined}>
      <button type="button" className={`inline-flex items-baseline gap-1 rounded [text-align:inherit] hover:text-ink-800 ${end ? 'flex-row-reverse' : ''} ${on ? 'text-ink-800' : ''}`} onClick={() => onSort({ key: k, desc: on ? !sort.desc : false })}>
        {children}
        <Icon name="chevronDown" className={`size-3 self-center transition ${on ? '' : 'opacity-0'} ${on && !sort.desc ? 'rotate-180' : ''}`} />
      </button>
    </th>
  );
}

/** Sort rows on the screen (lists that are already fully loaded). Text compares the Arabic way. */
export function sortRows<T>(rows: readonly T[], sort: SortState<string> | null, value: (row: T, key: string) => string | number | null | undefined): T[] {
  if (!sort) return [...rows];
  const collator = new Intl.Collator(['ar', 'en'], { numeric: true });
  const dir = sort.desc ? -1 : 1;
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  // Empty cells stay last in both directions.
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    if (x === y) return 0;
    if (empty(x)) return 1;
    if (empty(y)) return -1;
    return dir * (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y)));
  });
}

/** A titled card. */
export function Section({ title, sub, icon, actions, children, className, flush }: { title?: ReactNode; sub?: ReactNode; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`${flush ? 'card-flush' : 'card'} ${className ?? ''}`}>
      {(title || actions) && (
        <div className={`flex items-start gap-3 ${flush ? 'border-b border-ink-100 px-5 py-4' : 'mb-4'}`}>
          {icon && <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-600"><Icon name={icon} /></span>}
          <div className="min-w-0 flex-1">
            {title && <h3 className="card-title">{title}</h3>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** The row of controls at the top of a screen. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`mb-4 flex flex-wrap items-center gap-2 ${className ?? ''}`}>{children}</div>;
}

export function Empty({ text, icon = 'inbox', hint, action }: { text: string; icon?: IconName; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-ink-100 text-ink-400"><Icon name={icon} className="size-6" /></span>
      <div className="text-[14px] font-semibold text-ink-700">{text}</div>
      {hint && <div className="max-w-sm text-[13px] text-ink-500">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Callout({ tone = 'amber', icon = 'alert', children }: { tone?: 'amber' | 'red' | 'blue' | 'brand'; icon?: IconName; children: ReactNode }) {
  const c = { amber: 'border-amber-200 bg-amber-50 text-amber-900', red: 'border-red-200 bg-red-50 text-red-800', blue: 'border-sky-200 bg-sky-50 text-sky-900', brand: 'border-brand-200 bg-brand-50 text-brand-900' }[tone];
  return (
    <div className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13px] ${c}`}>
      <Icon name={icon} className="mt-0.5 size-4" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/* ---------------- Errors and toasts ---------------- */

export function useErrorText() {
  const { t } = useTranslation();
  return useCallback(
    (err: unknown): string => {
      if (err instanceof ApiError) {
        const params = { ...err.params };
        if (typeof params.permission === 'string') params.permission = t(`permissions.${params.permission}`, { defaultValue: params.permission });
        return t(err.code, { ...params, defaultValue: err.code });
      }
      return err instanceof Error ? err.message : String(err);
    },
    [t],
  );
}

interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error' | 'info';
}
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 start-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2 rtl:translate-x-1/2">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={`pointer-events-auto flex max-w-xl animate-pop-in items-center gap-2.5 rounded-xl px-4 py-3 text-[13.5px] font-medium shadow-pop ${t.kind === 'error' ? 'bg-red-600 text-white' : 'bg-ink-900 text-white'}`}>
            <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'info' ? 'info' : 'checkCircle'} className={`size-[18px] ${t.kind === 'ok' ? 'text-brand-300' : t.kind === 'info' ? 'text-sky-300' : ''}`} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/** Run an action; show its error as a toast. Returns undefined on failure. */
export function useAction() {
  const toast = useToast();
  const errText = useErrorText();
  return useCallback(
    async <T,>(fn: () => Promise<T>, okText?: string): Promise<T | undefined> => {
      try {
        const r = await fn();
        if (okText) toast(okText);
        return r;
      } catch (e) {
        if (e instanceof Error && e.message === 'cancelled') return undefined;
        toast(errText(e), 'error');
        return undefined;
      }
    },
    [toast, errText],
  );
}

/* ---------------- Manager approval ---------------- */

type Requester = (permission: string) => Promise<string | null>;
interface Approver {
  username: string;
  displayName: string;
  roleNameAr: string;
  roleNameEn: string;
}
const ApprovalCtx = createContext<Requester>(async () => null);

export function ApprovalProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [pending, setPending] = useState<{ permission: string; resolve: (v: string | null) => void } | null>(null);
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** Only the people who can approve this; null while they load. */
  const [users, setUsers] = useState<Approver[] | null>(null);
  const lastApprover = useRef('');

  const request: Requester = useCallback((permission) => {
    setSecret('');
    setError(null);
    setUsers(null);
    void call<Approver[]>('auth.approvers', { permission }).then((list) => {
      setUsers(list);
      setUsername((list.find((u) => u.username === lastApprover.current) ?? list[0])?.username ?? '');
    });
    return new Promise((resolve) => setPending({ permission, resolve }));
  }, []);

  const close = (v: string | null) => {
    pending?.resolve(v);
    setPending(null);
  };

  const approve = async () => {
    if (!pending || !username || !secret) return;
    try {
      const r = await call<{ token: string }>('auth.approve', { username, secret, permission: pending.permission });
      lastApprover.current = username;
      close(r.token);
    } catch (e) {
      setSecret('');
      setError(errText(e));
    }
  };

  return (
    <ApprovalCtx.Provider value={request}>
      {children}
      {pending && (
        <Dialog
          title={t('approval.title')}
          icon="lock"
          subtitle={t('approval.body', { permission: t(`permissions.${pending.permission}`, { defaultValue: pending.permission }) })}
          onClose={() => close(null)}
          footer={<><button className="btn" onClick={() => close(null)}>{t('common.cancel')}</button><button className="btn btn-primary" disabled={!username || !secret} onClick={() => void approve()}>{t('approval.approve')}</button></>}
        >
          {users?.length === 0 && <div className="mb-3"><Callout tone="amber">{t('approval.nobody')}</Callout></div>}
          <Field label={t('approval.manager')}>
            <select className="input" value={username} onChange={(e) => setUsername(e.target.value)}>
              {(users ?? []).map((u) => <option key={u.username} value={u.username}>{`${u.displayName} — ${i18n.language === 'en' ? u.roleNameEn : u.roleNameAr}`}</option>)}
            </select>
          </Field>
          <Field label={t('approval.secret')} className="mt-3">
            <input className="input" type="password" autoFocus value={secret} onChange={(e) => setSecret(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void approve()} />
          </Field>
          {error && <div className="mt-3"><Callout tone="red">{error}</Callout></div>}
        </Dialog>
      )}
    </ApprovalCtx.Provider>
  );
}

/**
 * Run `fn`; if the main process answers "permission missing", ask a manager to approve on
 * this screen and retry with the one-time approval token.
 */
export function useWithApproval() {
  const request = useContext(ApprovalCtx);
  return useCallback(
    async <T,>(fn: (tokens: Record<string, string>) => Promise<T>, keyFor: (permission: string) => string = () => 'approvalToken'): Promise<T> => {
      const tokens: Record<string, string> = {};
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          return await fn(tokens);
        } catch (e) {
          if (!isPermissionError(e)) throw e;
          const permission = String(e.params.permission);
          const token = await request(permission);
          if (!token) throw new Error('cancelled', { cause: e });
          tokens[keyFor(permission)] = token;
        }
      }
      throw new Error('cancelled');
    },
    [request],
  );
}

/* ---------------- Confirmation ---------------- */

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  /** A red button: the action deletes or throws something away. */
  danger?: boolean;
  /** Enter goes back instead of confirming: for a question that a second quick Enter must not answer. */
  focusCancel?: boolean;
}
const ConfirmCtx = createContext<(o: ConfirmOptions) => Promise<boolean>>(async () => false);

/** Ask before a destructive action. Enter (the focused button) confirms, Escape cancels. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...o, resolve })), []);
  const close = (v: boolean) => {
    pending?.resolve(v);
    setPending(null);
  };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {pending && (
        <Dialog
          title={pending.title}
          icon={pending.danger ? 'alert' : 'info'}
          onClose={() => close(false)}
          footer={
            <>
              <button autoFocus={pending.focusCancel} className="btn" onClick={() => close(false)}>{t('common.cancel')}</button>
              <button autoFocus={!pending.focusCancel} className={`btn min-w-28 ${pending.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => close(true)}>{pending.confirmLabel ?? t('common.confirm')}</button>
            </>
          }
        >
          {pending.body ? <div className="text-[14px] leading-relaxed text-ink-700">{pending.body}</div> : null}
        </Dialog>
      )}
    </ConfirmCtx.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmCtx);

/* ---------------- Small helpers ---------------- */

export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

/** Initials for an avatar: first letters of the first two words. */
export function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] ?? '').join('');
}
