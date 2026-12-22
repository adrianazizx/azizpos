import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp, type SessionInfo } from '../state';
import { Callout, initials, useErrorText } from '../components/ui';
import { Icon } from '../components/icons';
import { BrandPanel } from './Setup';

export function Login() {
  const { t } = useTranslation();
  const { setSession, refresh } = useApp();
  const errText = useErrorText();
  const [users, setUsers] = useState<{ username: string; displayName: string; hasPin: boolean }[]>([]);
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [kind, setKind] = useState<'pin' | 'password'>('pin');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const secretRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void call<typeof users>('auth.loginUsers').then((u) => {
      setUsers(u);
      if (u.length === 1 && u[0]) {
        setUsername(u[0].username);
        setKind(u[0].hasPin ? 'pin' : 'password');
      }
    });
  }, []);

  const submit = async () => {
    if (!username || !secret || busy) return;
    setError(null);
    setBusy(true);
    try {
      const s = await call<SessionInfo>('auth.login', { username, secret, kind });
      setSession(s);
      await refresh();
    } catch (e) {
      setSecret('');
      setError(errText(e));
      secretRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const selected = users.find((u) => u.username === username);
  const press = (k: string) => setSecret((s) => (k === 'del' ? s.slice(0, -1) : k === 'clear' ? '' : s.length < 12 ? s + k : s));
  return (
    <div className="grid h-full grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <BrandPanel />
      <div className="flex items-center justify-center overflow-auto p-8">
        <div className="w-full max-w-[400px]">
          <h1 className="text-[26px] font-bold text-ink-900">{t('login.title')}</h1>
          <p className="mt-1 mb-6 text-[14px] text-ink-500">{t('login.chooseUser')}</p>

          <div className="mb-5 grid grid-cols-2 gap-2">
            {users.map((u) => {
              const on = u.username === username;
              return (
                <button
                  key={u.username}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-start transition ${on ? 'border-brand-500 bg-brand-50 ring-3 ring-brand-500/15' : 'border-ink-200 bg-white hover:border-ink-300'}`}
                  onClick={() => { setUsername(u.username); setKind(u.hasPin ? 'pin' : 'password'); setSecret(''); setError(null); secretRef.current?.focus(); }}
                >
                  <span className={`grid size-10 shrink-0 place-items-center rounded-full text-[14px] font-bold ${on ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600'}`}>{initials(u.displayName)}</span>
                  <span className="min-w-0 truncate text-[14px] font-semibold text-ink-900">{u.displayName}</span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Icon name={kind === 'pin' ? 'key' : 'lock'} className="pointer-events-none absolute inset-y-0 start-4 my-auto size-5 text-ink-400" />
            <input
              className="input input-lg h-14 ps-12 text-center text-[20px] tracking-[0.4em] placeholder:tracking-normal placeholder:text-[15px]"
              ref={secretRef}
              type="password"
              autoFocus
              inputMode={kind === 'pin' ? 'numeric' : 'text'}
              placeholder={kind === 'pin' ? t('login.pin') : t('login.password')}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
            />
          </div>

          {kind === 'pin' && (
            <div className="mt-3 grid grid-cols-3 gap-2" dir="ltr">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'del'].map((k) => (
                <button key={k} type="button" tabIndex={-1} aria-label={k === 'del' ? '⌫' : k === 'clear' ? 'C' : k} className="btn num h-12 rounded-xl text-[18px] font-semibold text-ink-800" onMouseDown={(e) => e.preventDefault()} onClick={() => press(k)}>
                  {k === 'del' ? <Icon name="delete" className="!size-5" /> : k === 'clear' ? <span className="text-[13px] text-ink-500">C</span> : k}
                </button>
              ))}
            </div>
          )}

          {error && <div className="mt-4"><Callout tone="red">{error}</Callout></div>}

          <button className="btn btn-primary btn-lg mt-5 h-12 w-full" disabled={!username || !secret || busy} onClick={() => void submit()}>{t('login.signIn')}</button>
          {selected?.hasPin && (
            <button className="mt-3 w-full text-center text-[13px] font-semibold text-brand-700 hover:underline" onClick={() => { setKind(kind === 'pin' ? 'password' : 'pin'); setSecret(''); }}>
              {kind === 'pin' ? t('login.usePassword') : t('login.usePin')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
