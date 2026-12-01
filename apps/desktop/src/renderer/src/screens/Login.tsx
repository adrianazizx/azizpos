import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp, type SessionInfo } from '../state';
import { useErrorText } from '../components/ui';

export function Login() {
  const { t } = useTranslation();
  const { settings, setSession, refresh } = useApp();
  const errText = useErrorText();
  const [users, setUsers] = useState<{ username: string; displayName: string; hasPin: boolean }[]>([]);
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [kind, setKind] = useState<'pin' | 'password'>('pin');
  const [error, setError] = useState<string | null>(null);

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
    setError(null);
    try {
      const s = await call<SessionInfo>('auth.login', { username, secret, kind });
      setSession(s);
      await refresh();
    } catch (e) {
      setSecret('');
      setError(errText(e));
    }
  };

  const selected = users.find((u) => u.username === username);
  return (
    <div className="flex h-full items-center justify-center">
      <div className="w-full max-w-md card">
        <div className="mb-1 text-sm text-slate-500">{String(settings?.shop['shop.nameAr'] ?? '')}</div>
        <h1 className="mb-4 text-xl font-bold">{t('login.title')}</h1>
        <div className="mb-3 grid grid-cols-2 gap-2">
          {users.map((u) => (
            <button key={u.username} className={`btn justify-start ${u.username === username ? 'border-emerald-600 ring-2 ring-emerald-600/20' : ''}`} onClick={() => { setUsername(u.username); setKind(u.hasPin ? 'pin' : 'password'); setSecret(''); }}>
              {u.displayName}
            </button>
          ))}
        </div>
        <input
          className="input text-center text-lg tracking-widest"
          type="password"
          autoFocus
          inputMode={kind === 'pin' ? 'numeric' : 'text'}
          placeholder={kind === 'pin' ? t('login.pin') : t('login.password')}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void submit()}
        />
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        <div className="mt-3 flex items-center justify-between">
          {selected?.hasPin && (
            <button className="text-sm text-emerald-700 hover:underline" onClick={() => setKind(kind === 'pin' ? 'password' : 'pin')}>
              {kind === 'pin' ? t('login.usePassword') : t('login.usePin')}
            </button>
          )}
          <button className="btn btn-primary ms-auto" disabled={!username || !secret} onClick={() => void submit()}>{t('login.signIn')}</button>
        </div>
      </div>
    </div>
  );
}
