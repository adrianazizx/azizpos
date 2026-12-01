import { big, num } from './round';

/**
 * Split an integer total across weights so the parts sum exactly to the total
 * (largest-remainder method; ties go to the earliest index). Used to spread an
 * invoice discount over lines without losing or inventing a single minor unit.
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) {
    if (total !== 0) throw new RangeError('Cannot allocate a non-zero total over no weights');
    return [];
  }
  const t = big(total);
  const ws = weights.map((w) => {
    const b = big(w);
    if (b < 0n) throw new RangeError('Weights must not be negative');
    return b;
  });
  const sumW = ws.reduce((a, b) => a + b, 0n);
  if (sumW === 0n) {
    // No weight: put everything on the first part.
    return ws.map((_, i) => (i === 0 ? total : 0));
  }
  const sign = t < 0n ? -1n : 1n;
  const absT = t * sign;
  const base = ws.map((w) => (absT * w) / sumW);
  const rema = ws.map((w, i) => ({ i, r: (absT * w) % sumW }));
  let left = absT - base.reduce((a, b) => a + b, 0n);
  rema.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of rema) {
    if (left === 0n) break;
    base[i] = (base[i] as bigint) + 1n;
    left -= 1n;
  }
  return base.map((b) => num(b * sign));
}
