'use client';

import { useState } from 'react';

export function LoginForm({ labels }: { labels: { email: string; password: string; signIn: string; failed: string } }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
    });
    setBusy(false);
    if (res.ok) window.location.href = '/';
    else setError(labels.failed);
  }
  return (
    <form action={submit} className="card space-y-3">
      <input name="email" type="email" required autoComplete="username" placeholder={labels.email} className="w-full rounded-lg border px-3 py-2" />
      <input name="password" type="password" required autoComplete="current-password" placeholder={labels.password} className="w-full rounded-lg border px-3 py-2" />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button disabled={busy} className="w-full rounded-lg bg-slate-900 py-2 text-white">{labels.signIn}</button>
    </form>
  );
}
