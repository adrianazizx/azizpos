import { useState } from 'react';

export interface Bar {
  readonly key: string;
  /** Short label under the bar (e.g. the day of the month). */
  readonly label: string;
  /** Shown above the chart while the bar is pointed at (e.g. the full date). */
  readonly title: string;
  readonly value: number;
}

/**
 * Bars for a short series such as the last 14 days. Drawn in plain HTML (no chart package, like the
 * in-house icons, DECISIONS T32), so it runs right to left in Arabic like the rest of the screen.
 * The last bar is shown by default; pointing at another shows its value.
 */
export function BarChart({ bars, format, label, height = 168 }: { bars: readonly Bar[]; format: (v: number) => string; label: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...bars.map((b) => b.value));
  const shown = hover ?? bars.length - 1;
  const current = bars[shown];
  return (
    <div role="img" aria-label={label}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium text-ink-500">{current?.title}</span>
        <b className="num text-[17px] text-ink-900">{current ? format(current.value) : ''}</b>
      </div>
      <div className="flex items-end gap-1.5 border-b border-ink-150" style={{ height }} onMouseLeave={() => setHover(null)}>
        {bars.map((b, i) => (
          <div key={b.key} className="flex h-full flex-1 cursor-default flex-col justify-end" onMouseEnter={() => setHover(i)}>
            <div
              className={`min-h-[3px] rounded-t-[5px] transition-colors ${i === shown ? 'bg-brand-600' : i === bars.length - 1 ? 'bg-brand-400' : 'bg-brand-200 hover:bg-brand-300'}`}
              style={{ height: max > 0 && b.value > 0 ? `${(b.value / max) * 100}%` : 3 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {bars.map((b, i) => (
          <span key={b.key} className={`num flex-1 text-center text-[10.5px] ${i === shown ? 'font-bold text-ink-800' : 'text-ink-400'}`}>{b.label}</span>
        ))}
      </div>
    </div>
  );
}
