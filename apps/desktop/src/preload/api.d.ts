export interface AzizBridge {
  invoke(method: string, args?: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: { code: string; params?: Record<string, string | number> } }>;
  onEvent(fn: (e: unknown) => void): () => void;
}

declare global {
  interface Window {
    azizpos: AzizBridge;
  }
}
