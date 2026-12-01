/** Typed access to the main process. Every call goes through the single validated channel. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export async function call<T = unknown>(method: string, args?: unknown): Promise<T> {
  const r = await window.azizpos.invoke(method, args);
  if (r.ok) return r.value as T;
  throw new ApiError(r.error.code, r.error.params ?? {});
}

export function onEvent(fn: (e: { type: string; [k: string]: unknown }) => void): () => void {
  return window.azizpos.onEvent((e) => fn(e as { type: string }));
}

export const isPermissionError = (e: unknown): e is ApiError => e instanceof ApiError && e.code === 'errors.permission';
