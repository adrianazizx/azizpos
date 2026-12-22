/** Telling a scanner from a person (DECISIONS T81): the timing rules, without a browser. */
import { describe, expect, it } from 'vitest';
import { BURST_END_MS, ScanBurst } from '../src/renderer/src/lib/scanBurst';

/** Type a text with a gap between keys, then Enter; the kinds of step, and the code if it was a scan. */
function type(text: string, gap: number, enterAfter = gap) {
  const b = new ScanBurst();
  let at = 1_000;
  const kinds = [...text].map((c) => b.char(c, (at += gap)).kind);
  const end = b.enter(at + enterAfter);
  return { kinds, code: end.kind === 'done' ? end.code : null };
}

describe('scanner or person', () => {
  it('reads a code typed a few milliseconds per key, and swallows it from the fourth key on', () => {
    expect(type('6211000100025', 3)).toEqual({ kinds: ['start', 'pass', 'pass', 'caught', ...Array.from({ length: 9 }, () => 'more')], code: '6211000100025' });
    expect(type('96385074', 20).code).toBe('96385074');
    expect(type('A002', 10).code).toBe('A002');
  });
  it('leaves people alone: fast typing, a rolled pair of keys, an amount and Enter', () => {
    expect(type('225', 5)).toEqual({ kinds: ['start', 'pass', 'pass'], code: null });
    expect(type('15000', 70)).toEqual({ kinds: Array.from({ length: 5 }, () => 'start'), code: null });
    const b = new ScanBurst();
    // "1", then "2" and "3" rolled together, then "4": never four in a row.
    expect([b.char('1', 0).kind, b.char('2', 90).kind, b.char('3', 105).kind, b.char('4', 190).kind, b.enter(300).kind]).toEqual(['start', 'start', 'pass', 'start', 'pass']);
  });
  it('waits for a slow key inside a scan, but an Enter long after it is a person', () => {
    const b = new ScanBurst();
    let at = 0;
    for (const c of '62110') b.char(c, (at += 5));
    expect(b.char('0', (at += 90)).kind).toBe('more');
    expect(b.enter(at + BURST_END_MS + 1).kind).toBe('pass');
    expect(b.scanning).toBe(false);
  });
  it('takes a code from a scanner that sends no Enter, if it is as long as one', () => {
    const fast = (text: string) => {
      const b = new ScanBurst();
      [...text].forEach((c, i) => b.char(c, i * 4));
      return b.silence();
    };
    expect(fast('6211000100025')).toBe('6211000100025');
    expect(fast('1234')).toBeNull();
    expect(fast('12')).toBeNull();
  });
});
