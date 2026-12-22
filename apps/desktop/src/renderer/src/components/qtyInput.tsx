import { useState } from 'react';
import { parseQty, qty as fmtQty } from '../lib/format';

/**
 * A quantity typed straight into a row. While it has the focus it shows exactly what was typed, so "1.5" can
 * be written: showing the parsed number after each key turned "1." back into "1", and 1.5 became 15 (T82).
 * The line follows each valid number at once; leaving the box, or Enter, shows it tidied up.
 */
export function QtyInput({ value, onChange, onFocus, onEnter, className, label }: { value: number; onChange: (qtyE3: number) => void; onFocus?: () => void; onEnter?: () => void; className?: string; label: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className={className}
      inputMode="decimal"
      aria-label={label}
      value={text ?? fmtQty(value)}
      onFocus={(e) => {
        onFocus?.();
        e.target.select();
      }}
      onChange={(e) => {
        setText(e.target.value);
        const q = parseQty(e.target.value);
        if (q) onChange(q);
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        setText(null);
        onEnter?.();
      }}
    />
  );
}
