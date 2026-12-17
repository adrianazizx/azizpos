'use client';

import { useActionState } from 'react';
import { Icon } from '@azizpos/ui/icons';
import { newEnrolmentCode } from '../../actions';

export function EnrolForm({ labels }: { labels: { newCode: string; deviceName: string; create: string; codeShown: string } }) {
  const [state, action, pending] = useActionState(newEnrolmentCode, { code: null });
  return (
    <section className="card">
      <h3 className="card-title mb-3 flex items-center gap-2"><Icon name="key" className="size-4 text-ink-500" />{labels.newCode}</h3>
      <form action={action} className="flex gap-2">
        <input name="deviceName" placeholder={labels.deviceName} className="input flex-1" maxLength={60} />
        <button disabled={pending} className="btn btn-primary">{labels.create}</button>
      </form>
      {state.code && (
        <div className="mt-3 rounded-lg border border-brand-200 bg-brand-50 px-3.5 py-3 text-[13px] text-brand-900">
          {labels.codeShown}
          <div className="num mt-1 select-all text-[22px] font-bold tracking-wide">{state.code}</div>
        </div>
      )}
    </section>
  );
}
