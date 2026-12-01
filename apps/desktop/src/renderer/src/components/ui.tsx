import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, call, isPermissionError } from '../api';

/* ---------------- Dialog ---------------- */

export function Dialog({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean | 'xl'; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`flex max-h-[92vh] w-full flex-col rounded-2xl bg-white shadow-2xl ${wide === 'xl' ? 'max-w-6xl' : wide ? 'max-w-3xl' : 'max-w-md'}`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-bold">{title}</h2>
          <button className="text-xl leading-none text-slate-400 hover:text-slate-700" onClick={onClose} aria-label="close">×</button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className ?? ''}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-emerald-600" />
      {label}
    </label>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: [T, string][] }) {
  return (
    <div className="mb-3 flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map(([k, label]) => (
        <button key={k} onClick={() => onChange(k)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${value === k ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
          {label}
        </button>
      ))}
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
      <div className="pointer-events-none fixed bottom-4 start-4 z-[60] flex flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto rounded-lg px-4 py-2 text-sm text-white shadow-lg ${t.kind === 'error' ? 'bg-red-600' : t.kind === 'info' ? 'bg-slate-800' : 'bg-emerald-600'}`}>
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
const ApprovalCtx = createContext<Requester>(async () => null);

export function ApprovalProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [pending, setPending] = useState<{ permission: string; resolve: (v: string | null) => void } | null>(null);
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<{ username: string; displayName: string }[]>([]);

  const request: Requester = useCallback((permission) => {
    setSecret('');
    setError(null);
    void call<{ username: string; displayName: string }[]>('auth.loginUsers').then(setUsers);
    return new Promise((resolve) => setPending({ permission, resolve }));
  }, []);

  const close = (v: string | null) => {
    pending?.resolve(v);
    setPending(null);
  };

  const approve = async () => {
    if (!pending) return;
    try {
      const r = await call<{ token: string }>('auth.approve', { username, secret, permission: pending.permission });
      close(r.token);
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <ApprovalCtx.Provider value={request}>
      {children}
      {pending && (
        <Dialog title={t('approval.title')} onClose={() => close(null)} footer={<><button className="btn" onClick={() => close(null)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => void approve()}>{t('approval.approve')}</button></>}>
          <p className="mb-3 text-sm">{t('approval.body', { permission: t(`permissions.${pending.permission}`, { defaultValue: pending.permission }) })}</p>
          <Field label={t('approval.manager')}>
            <select className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus>
              <option value="" />
              {users.map((u) => <option key={u.username} value={u.username}>{u.displayName}</option>)}
            </select>
          </Field>
          <Field label={t('approval.secret')} className="mt-2">
            <input className="input" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void approve()} />
          </Field>
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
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

/* ---------------- Small helpers ---------------- */

export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

export function Empty({ text }: { text: string }) {
  return <div className="py-10 text-center text-sm text-slate-400">{text}</div>;
}
