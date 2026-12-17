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
    <form action={submit} className="card flex flex-col gap-3 p-6 shadow-pop">
      <label>
        <span className="label">{labels.login}</span>
        <input name="login" type="text" required autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} dir="ltr" className="input input-lg" />
      </label>
      <label>
        <span className="label">{labels.password}</span>
        <input name="password" type="password" required autoComplete="current-password" dir="ltr" className="input input-lg" />
      </label>
      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-700" role="alert">{error}</p>}
      <button disabled={busy} className="btn btn-primary btn-lg mt-1 w-full">{labels.signIn}</button>
    </form>
  );
}
