/** The first-day checklist, as `setup.progress` returns it (DECISIONS T89). */
export type SetupStep = 'items' | 'users' | 'printer' | 'backup' | 'cloud' | 'shift';
export interface SetupProgress {
  readonly steps: readonly { readonly key: SetupStep; readonly done: boolean }[];
  /** Show it: something is left, this user can do it, and it was not dismissed. */
  readonly show: boolean;
}
