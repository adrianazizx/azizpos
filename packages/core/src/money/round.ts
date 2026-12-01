/**
 * Integer rounding primitives. Every division of money in the product goes
 * through `divRound`, so there is exactly one place that decides how halves
 * and remainders behave.
 *
 * Modes (all symmetric around zero unless stated):
 *  - 'half-up'   nearest; a half goes AWAY from zero (2.5 -> 3, -2.5 -> -3). Default.
 *                Symmetric so that a return rounds exactly like the sale it reverses.
 *  - 'half-even' nearest; a half goes to the even neighbour (banker's rounding).
 *  - 'up'        away from zero (2.1 -> 3, -2.1 -> -3).
 *  - 'down'      toward zero (2.9 -> 2, -2.9 -> -2).
 *  - 'ceil'      toward +infinity.
 *  - 'floor'     toward -infinity.
 */
export type RoundingMode = 'half-up' | 'half-even' | 'up' | 'down' | 'ceil' | 'floor';

export const ROUNDING_MODES: readonly RoundingMode[] = [
  'half-up',
  'half-even',
  'up',
  'down',
  'ceil',
  'floor',
];

/** Divide two integers and round the quotient with the given mode. */
export function divRound(numerator: bigint, denominator: bigint, mode: RoundingMode = 'half-up'): bigint {
  if (denominator === 0n) throw new RangeError('Division by zero');
  let n = numerator;
  let d = denominator;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const q = n / d; // BigInt division truncates toward zero
  const r = n % d; // remainder carries the sign of n
  if (r === 0n) return q;
  const sign = n < 0n ? -1n : 1n;
  const twiceAbsR = (r < 0n ? -r : r) * 2n;
  switch (mode) {
    case 'down':
      return q;
    case 'up':
      return q + sign;
    case 'ceil':
      return sign > 0n ? q + 1n : q;
    case 'floor':
      return sign < 0n ? q - 1n : q;
    case 'half-up':
      return twiceAbsR >= d ? q + sign : q;
    case 'half-even':
      if (twiceAbsR > d) return q + sign;
      if (twiceAbsR < d) return q;
      return q % 2n === 0n ? q : q + sign;
  }
}

/** Round an integer to a multiple of `step` (step > 0). */
export function roundToMultiple(value: bigint, step: bigint, mode: RoundingMode = 'half-up'): bigint {
  if (step <= 0n) throw new RangeError('Rounding step must be positive');
  return divRound(value, step, mode) * step;
}

/** Convert a JS number to bigint, refusing anything that is not a safe integer. */
export function big(n: number): bigint {
  if (!Number.isSafeInteger(n)) throw new RangeError(`Not a safe integer: ${n}`);
  return BigInt(n);
}

/** Convert a bigint back to a JS number, refusing values outside the safe range. */
export function num(b: bigint): number {
  if (b > BigInt(Number.MAX_SAFE_INTEGER) || b < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError(`Value out of safe integer range: ${b}`);
  }
  return Number(b);
}

export function absBig(b: bigint): bigint {
  return b < 0n ? -b : b;
}
