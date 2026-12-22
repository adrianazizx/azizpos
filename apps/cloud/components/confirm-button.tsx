'use client';

import { useState } from 'react';

/** A button that asks before it submits its form: what will happen, then a red button and a way back. */
export function ConfirmButton({ label, question, confirm, cancel, className }: { label: string; question: string; confirm: string; cancel: string; className?: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={`btn btn-sm border-red-200 text-red-700 hover:bg-red-50 ${className ?? ''}`} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="mt-2 basis-full rounded-lg border border-red-200 bg-red-50 px-3.5 py-3" role="alertdialog" aria-label={label}>
      <p className="text-[13px] leading-relaxed text-red-900">{question}</p>
      <div className="mt-2.5 flex gap-2">
        <button type="submit" className="btn btn-danger btn-sm">{confirm}</button>
        <button type="button" className="btn btn-sm" onClick={() => setAsking(false)}>{cancel}</button>
      </div>
    </div>
  );
}
