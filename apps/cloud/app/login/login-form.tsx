'use client';

import { useState } from 'react';

/** One box for the login: a username (`azizadmin`), or the e-mail of an account made before usernames (T74). */
export function LoginForm({ labels }: { labels: { login: string; password: string; signIn: string; failed: string } }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    const login = String(form.get('login') ?? '').trim();
    const password = form.get('password');
    const byEmail = login.includes('@');
    const res = await fetch(byEmail ? '/api/auth/sign-in/email' : '/api/auth/sign-in/username', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(byEmail ? { email: login, password } : { username: login, password }),
    });
    setBusy(false);
    if (res.ok) window.location.href = '/';
    else setError(labels.failed);
  }
  return (
    <form action={submit} className="card space-y-3">
      <input name="login" type="text" required autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} dir="ltr" placeholder={labels.login} className="w-full rounded-lg border px-3 py-2" />
      <input name="password" type="password" required autoComplete="current-password" placeholder={labels.password} className="w-full rounded-lg border px-3 py-2" />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button disabled={busy} className="w-full rounded-lg bg-slate-900 py-2 text-white">{labels.signIn}</button>
    </form>
  );
}
