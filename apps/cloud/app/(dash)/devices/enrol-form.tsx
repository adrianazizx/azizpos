'use client';

import { useActionState } from 'react';
import { newEnrolmentCode } from '../../actions';

export function EnrolForm({ labels }: { labels: { newCode: string; deviceName: string; create: string; codeShown: string } }) {
  const [state, action, pending] = useActionState(newEnrolmentCode, { code: null });
  return (
    <section className="card">
      <h2 className="mb-2 font-bold">{labels.newCode}</h2>
      <form action={action} className="flex gap-2">
        <input name="deviceName" placeholder={labels.deviceName} className="flex-1 rounded-lg border px-2 py-1.5" />
        <button disabled={pending} className="rounded-lg bg-slate-900 px-3 py-1.5 text-white">{labels.create}</button>
      </form>
      {state.code && (
        <p className="mt-3 text-sm">
          {labels.codeShown} <b className="num text-lg">{state.code}</b>
        </p>
      )}
    </section>
  );
}
