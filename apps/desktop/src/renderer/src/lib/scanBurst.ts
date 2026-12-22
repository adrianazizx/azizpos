/**
 * Telling a barcode scanner from a person at the keyboard (DECISIONS T81). A scanner is a keyboard that types
 * a whole code a few milliseconds per key and then Enter. Pure (no DOM), so the timing rules are tested on
 * their own; lib/scanner.ts feeds it the window's keys.
 */

/** Keys closer together than this belong to one burst. People roll two keys this fast, never four in a row. */
export const BURST_GAP_MS = 40;
/** From this many keys on it is a scanner. */
export const BURST_MIN = 4;
/** A scanner that sends no Enter: the code is over after this much silence. */
export const BURST_END_MS = 120;
/** Without an Enter to end it, only something as long as a real code counts. */
export const MIN_WITHOUT_ENTER = 6;

export type BurstStep =
  /** An ordinary key: leave it alone. */
  | { readonly kind: 'pass' }
  /** The first key of what may become a scan: remember the field's text now. */
  | { readonly kind: 'start' }
  /** It just became clear this is a scanner: put the field back as it was and swallow this key. */
  | { readonly kind: 'caught' }
  /** Another key of the scan: swallow it. */
  | { readonly kind: 'more' }
  /** Enter at the end of a scan: swallow it and use the code. */
  | { readonly kind: 'done'; readonly code: string };

export class ScanBurst {
  private keys = '';
  private last = Number.NEGATIVE_INFINITY;

  /** True once the keys so far can only come from a scanner. */
  get scanning(): boolean {
    return this.keys.length >= BURST_MIN;
  }

  /** One character key, with the time it was pressed (event time, not the time it was handled). */
  char(c: string, at: number): BurstStep {
    const together = this.keys !== '' && at - this.last <= (this.scanning ? BURST_END_MS : BURST_GAP_MS);
    this.last = at;
    if (!together) {
      this.keys = c;
      return { kind: 'start' };
    }
    this.keys += c;
    if (this.keys.length < BURST_MIN) return { kind: 'pass' };
    return { kind: this.keys.length === BURST_MIN ? 'caught' : 'more' };
  }

  /** Enter (or Tab, which some scanners send). */
  enter(at: number): BurstStep {
    const code = this.scanning && at - this.last <= BURST_END_MS ? this.keys : null;
    this.reset();
    return code ? { kind: 'done', code } : { kind: 'pass' };
  }

  /** Silence after the keys: the code, if it is long enough to be one. */
  silence(): string | null {
    const code = this.scanning && this.keys.length >= MIN_WITHOUT_ENTER ? this.keys : null;
    this.reset();
    return code;
  }

  reset(): void {
    this.keys = '';
    this.last = Number.NEGATIVE_INFINITY;
  }
}
