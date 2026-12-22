/**
 * Scans reach the screen that wants them, whatever has the focus (DECISIONS T81). One capture listener on the
 * window recognises a scanner by its speed (lib/scanBurst.ts). Before this a scan was just typing: into the
 * "paid" box it became the money received and its Enter confirmed the sale; into a quantity it became the
 * quantity; on a button it was lost and its Enter pressed the button.
 *
 * A screen registers what it does with a scan (`useScanner`). A box marked `data-scan-native` (the item
 * search, a barcode or serial field) is meant to receive scans and is left alone.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { BURST_END_MS, ScanBurst } from './scanBurst';

/** take: the code goes to `onScan`. block: the scan is thrown away and `onBlocked` says why. native: plain typing. */
export type ScanMode = 'take' | 'block' | 'native';

export interface ScanHandler {
  readonly mode: () => ScanMode;
  readonly onScan: (code: string) => void;
  readonly onBlocked?: () => void;
}

type Box = HTMLInputElement | HTMLTextAreaElement;
const isBox = (el: Element | null): el is Box => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file'].includes(el.type));

/** Registered screens, innermost last: the top one gets the scan. */
const handlers: { current: ScanHandler }[] = [];

/** Put a text back the way React notices: through the element's own setter, then an input event. */
function restore(box: Box, value: string): void {
  if (box.value === value) return;
  const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(box, value);
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

function install(): () => void {
  const burst = new ScanBurst();
  let before: { box: Box; value: string } | null = null;
  let mode: ScanMode = 'native';
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const deliver = (code: string) => {
    const h = handlers[handlers.length - 1]?.current;
    if (mode === 'take') h?.onScan(code);
    else if (mode === 'block') h?.onBlocked?.();
  };
  const swallow = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onKey = (e: KeyboardEvent) => {
    // A key held down repeats as fast as a scanner types; shortcuts are not text.
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Shift') return;
    if (e.key === 'Enter' || e.key === 'Tab') {
      stop();
      const s = burst.enter(e.timeStamp);
      if (s.kind !== 'done' || mode === 'native') return;
      swallow(e);
      before = null;
      return deliver(s.code);
    }
    if (e.key.length !== 1) return burst.reset();
    const s = burst.char(e.key, e.timeStamp);
    if (s.kind === 'start') {
      stop();
      const el = document.activeElement;
      const h = handlers[handlers.length - 1]?.current;
      mode = !h || el?.closest('[data-scan-native]') ? 'native' : h.mode();
      before = isBox(el) ? { box: el, value: el.value } : null;
      return;
    }
    if (mode === 'native' || s.kind === 'pass') return;
    swallow(e);
    if (s.kind === 'caught' && before) restore(before.box, before.value);
    stop();
    timer = setTimeout(() => {
      timer = null;
      const code = burst.silence();
      if (code) deliver(code);
    }, BURST_END_MS);
  };
  window.addEventListener('keydown', onKey, true);
  return () => {
    stop();
    window.removeEventListener('keydown', onKey, true);
  };
}

let uninstall: (() => void) | null = null;

/** Receive scans while the component is mounted; the last one mounted gets them. */
export function useScanner(handler: ScanHandler): void {
  const ref = useRef(handler);
  useLayoutEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    handlers.push(ref);
    uninstall ??= install();
    return () => {
      handlers.splice(handlers.indexOf(ref), 1);
      if (handlers.length === 0) {
        uninstall?.();
        uninstall = null;
      }
    };
  }, []);
}
