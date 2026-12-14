import { useEffect, useRef, useState } from 'react';
import { call } from '../api';

/**
 * Keep a screen's unposted form in the main process (DECISIONS T53), so it is still there after
 * another screen, a logout or a restart. `restore` runs once with what was kept; each change is
 * saved a moment later, and at once when the screen closes. An empty form removes what was kept.
 */
export function useKeptForm<T extends Record<string, unknown>>(prefix: 'purchases', value: T, isEmpty: (v: T) => boolean, restore: (v: T) => void) {
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const saved = useRef('null');
  const latest = useRef(value);
  latest.current = value;
  const payload = (v: T) => (isEmpty(v) ? null : v);

  useEffect(() => {
    let live = true;
    call<T | null>(`${prefix}.current`)
      .then((kept) => {
        if (!live || !kept || !isEmpty(latest.current)) return;
        saved.current = JSON.stringify(kept);
        restore(kept);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!live) return;
        readyRef.current = true;
        setReady(true);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const json = JSON.stringify(payload(value));
    if (json === saved.current) return;
    const h = setTimeout(() => {
      saved.current = json;
      void call(`${prefix}.saveCurrent`, { form: payload(value) }).catch(() => undefined);
    }, 300);
    return () => clearTimeout(h);
  });

  useEffect(
    () => () => {
      const json = JSON.stringify(payload(latest.current));
      if (readyRef.current && json !== saved.current) void call(`${prefix}.saveCurrent`, { form: payload(latest.current) }).catch(() => undefined);
    },
    [],
  );
}
