'use client';

/**
 * Price check: scan a barcode or a shelf label's QR code with the phone's camera (DECISIONS T77,
 * T79), or type a name, code or barcode. The browser's own BarcodeDetector is used
 * where it reads retail codes (Android Chrome); elsewhere (iPhone Safari) the `barcode-detector`
 * ponyfill is loaded on demand, with its ZXing WebAssembly file served from this site
 * (/zxing/zxing_reader.wasm, copied and checked at build), never from a CDN.
 * A hit asks the server for the item and opens its page; typed text may also find it by name.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Icon } from '@azizpos/ui/icons';
import { lookupCode } from '@/app/actions';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] as const;

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

async function makeDetector(): Promise<Detector> {
  const native = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: readonly string[] }): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (native) {
    const supported = await native.getSupportedFormats().catch(() => [] as string[]);
    if (supported.includes('ean_13')) return new native({ formats: FORMATS.filter((f) => supported.includes(f)) });
  }
  const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill');
  prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? `/zxing/${path}` : prefix + path) },
    fireImmediately: true,
  });
  return new BarcodeDetector({ formats: [...FORMATS] }) as unknown as Detector;
}

export interface ScannerLabels {
  readonly hint: string;
  readonly start: string;
  readonly stop: string;
  readonly torch: string;
  readonly denied: string;
  readonly unavailable: string;
  readonly typeCode: string;
  readonly find: string;
  readonly notFound: string;
  readonly browse: string;
  readonly loading: string;
}

type State = 'idle' | 'starting' | 'scanning' | 'looking' | 'denied' | 'unavailable';

export function Scanner({ labels }: { labels: ScannerLabels }) {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, setState] = useState<State>('idle');
  const [torch, setTorch] = useState<boolean | null>(null);
  const [code, setCode] = useState('');
  const [missing, setMissing] = useState<string | null>(null);

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setTorch(null);
  }, []);

  const find = useCallback(
    async (raw: string, typed = false): Promise<boolean> => {
      const value = raw.trim();
      if (!value) return false;
      setMissing(null);
      const r = await lookupCode(value, typed);
      if ('href' in r) {
        stop();
        router.push(r.href);
        return true;
      }
      setMissing(value);
      return false;
    },
    [router, stop],
  );

  const start = useCallback(async () => {
    setMissing(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('unavailable');
      return;
    }
    setState('starting');
    try {
      const detector = await makeDetector();
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      stream.current = s;
      const v = video.current;
      if (!v) return;
      v.srcObject = s;
      await v.play();
      const track = s.getVideoTracks()[0];
      const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
      setTorch(caps.torch ? false : null);
      setState('scanning');
      const tick = async () => {
        if (!stream.current || !video.current) return;
        try {
          const hits = video.current.readyState >= 2 ? await detector.detect(video.current) : [];
          const value = hits[0]?.rawValue;
          if (value) {
            navigator.vibrate?.(60);
            setState('looking');
            if (await find(value)) return;
            setState('scanning');
            timer.current = setTimeout(() => void tick(), 1500);
            return;
          }
        } catch {
          // A frame the detector cannot read: try the next one.
        }
        timer.current = setTimeout(() => void tick(), 160);
      };
      void tick();
    } catch (e) {
      stop();
      const name = e instanceof Error ? e.name : '';
      setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
    }
  }, [find, stop]);

  useEffect(() => {
    void start();
    return stop;
  }, [start, stop]);

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }).then(() => setTorch(!torch), () => setTorch(null));
  };

  const live = state === 'scanning' || state === 'looking' || state === 'starting';
  return (
    <div className="flex flex-col gap-4">
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl bg-ink-950 sm:aspect-video">
        <video ref={video} className={`size-full object-cover ${live ? '' : 'hidden'}`} muted playsInline />
        {live && (
          <>
            <div className="pointer-events-none absolute inset-x-[12%] top-1/2 h-[28%] -translate-y-1/2 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]">
              <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-brand-400" />
            </div>
            <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/60 to-transparent p-3 text-white">
              <span className="text-[13px] font-medium">{state === 'starting' ? labels.loading : labels.hint}</span>
              <span className="flex gap-2">
                {torch !== null && (
                  <button type="button" onClick={() => void toggleTorch()} className={`btn btn-sm border-white/20 ${torch ? 'bg-amber-300 text-ink-900' : 'bg-white/15 text-white'}`}>
                    <Icon name="torch" />
                    {labels.torch}
                  </button>
                )}
                <button type="button" onClick={() => { stop(); setState('idle'); }} className="btn btn-sm border-white/20 bg-white/15 text-white">{labels.stop}</button>
              </span>
            </div>
          </>
        )}
        {!live && (
          <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-ink-300">
            <span className="grid size-14 place-items-center rounded-2xl bg-white/10"><Icon name="camera" className="size-7" /></span>
            {state === 'denied' && <p className="max-w-xs text-[13px]">{labels.denied}</p>}
            {state === 'unavailable' && <p className="max-w-xs text-[13px]">{labels.unavailable}</p>}
            {state !== 'unavailable' && (
              <button type="button" onClick={() => void start()} className="btn btn-primary btn-lg">
                <Icon name="camera" />
                {labels.start}
              </button>
            )}
          </div>
        )}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void find(code, true);
        }}
      >
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={labels.typeCode} className="input input-lg min-w-0 flex-1" dir="auto" type="search" inputMode="search" autoComplete="off" enterKeyHint="search" aria-label={labels.typeCode} />
        <button className="btn btn-primary btn-lg">{labels.find}</button>
      </form>
      {missing && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900" role="status">
          <Icon name="alert" className="mt-0.5 size-4" />
          <span className="min-w-0 flex-1">{labels.notFound.replace('{code}', missing)}</span>
        </div>
      )}
      <Link href="/stock" className="btn btn-lg btn-soft"><Icon name="box" />{labels.browse}</Link>
    </div>
  );
}
