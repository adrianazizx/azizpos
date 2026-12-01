/**
 * Errors shown to the user carry an i18n key (renderer translates it) and parameters.
 * Anything else is an unexpected failure and is logged.
 */
export class AppError extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string | number> = {},
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'AppError';
  }
}

export class PermissionError extends AppError {
  constructor(readonly permission: string) {
    super('errors.permission', { permission });
    this.name = 'PermissionError';
  }
}

export function assert(condition: unknown, code: string, params?: Record<string, string | number>): asserts condition {
  if (!condition) throw new AppError(code, params);
}
