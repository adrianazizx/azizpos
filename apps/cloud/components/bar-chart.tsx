'use client';

import { useState } from 'react';

export interface Bar {
  readonly key: string;
  /** Short label under the bar (the day of the month). */
  readonly label: string;
  /** Shown above the chart while the bar is pointed at (the full date). */
  readonly title: string;
  /** Already formatted value. */
  readonly text: string;
  readonly value: number;
}

/**
 * The till's bar chart (apps/desktop/src/renderer/src/components/BarChart.tsx) in plain HTML, so it
 * runs right to left in Arabic. The last bar shows by default; tapping or pointing at another shows its value.
 */
export function BarChart({ bars, label, height = 150 }: { bars: readonly Bar[]; label: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...bars.map((b) => b.value));
  const shown = hover ?? bars.length - 1;
  const current = bars[shown];
  return (
    <div role="img" aria-label={label}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium text-ink-500">{current?.title}</span>
        <b className="num text-[17px] text-ink-900">{current?.text ?? ''}</b>
      </div>
      <div className="flex items-end gap-1 border-b border-ink-150 sm:gap-1.5" style={{ height }} onMouseLeave={() => setHover(null)}>
        {bars.map((b, i) => (
          <div key={b.key} className="flex h-full min-w-0 flex-1 cursor-default flex-col justify-end" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
            <div
              className={`min-h-[3px] rounded-t-[5px] transition-colors ${i === shown ? 'bg-brand-600' : i === bars.length - 1 ? 'bg-brand-400' : 'bg-brand-200 hover:bg-brand-300'}`}
              style={{ height: max > 0 && b.value > 0 ? `${(b.value / max) * 100}%` : 3 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1 sm:gap-1.5">
        {bars.map((b, i) => (
          // With a month of bars on a phone the numbers do not fit side by side (they pushed the page sideways): every fifth one there.
          <span key={b.key} className={`num min-w-0 flex-1 text-center text-[10px] whitespace-nowrap sm:text-[10.5px] ${i === shown ? 'font-bold text-ink-800' : 'text-ink-400'}`}><span className={bars.length > 16 && (bars.length - 1 - i) % 5 !== 0 ? 'hidden sm:inline' : '-mx-2 inline-block'}>{b.label}</span></span>
        ))}
      </div>
    </div>
  );
}
