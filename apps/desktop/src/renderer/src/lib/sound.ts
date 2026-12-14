/**
 * Sale-screen sounds made with WebAudio (no audio files, nothing fetched). "ok" is one short high
 * tone; "error" is two low tones, so an unknown code is heard even when the cashier looks away.
 */
let audio: AudioContext | null = null;

export function scanSound(kind: 'ok' | 'error'): void {
  try {
    audio ??= new AudioContext();
    const start = audio.currentTime + 0.01;
    const tones: [freq: number, at: number, length: number][] = kind === 'ok' ? [[1320, 0, 0.07]] : [[330, 0, 0.11], [330, 0.16, 0.11]];
    for (const [freq, at, length] of tones) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + at);
      gain.gain.exponentialRampToValueAtTime(0.18, start + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
      osc.connect(gain).connect(audio.destination);
      osc.start(start + at);
      osc.stop(start + at + length + 0.02);
    }
  } catch {
    /* no sound device: the screen still shows what happened */
  }
}

/** Play a scan sound if the till's setting allows it. */
export function scanFeedback(kind: 'ok' | 'error', setting: unknown): void {
  if (setting === 'all' || (setting !== 'off' && kind === 'error')) scanSound(kind);
}
