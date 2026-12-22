/**
 * The first-day checklist on Home (DECISIONS T89): what a new shop still has to do before it sells for
 * real. Read from what is already saved, so a step ticks itself; nothing here blocks selling.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { items, shifts, users } from '@azizpos/db/sqlite';
import type { SetupProgress } from '../../shared/setupProgress';
import type { AppContext } from './context';
import { backupHistory } from './backup';
import { getDeviceSettings } from './settings';

const DISMISSED = 'setupChecklistDismissed';

export function setupProgress(ctx: AppContext, enrolled: boolean): SetupProgress {
  ctx.requireSession();
  const count = (n: { n: number } | undefined) => n?.n ?? 0;
  const itemCount = count(ctx.db.select({ n: sql<number>`count(*)` }).from(items).where(isNull(items.deletedAt)).get());
  const userCount = count(ctx.db.select({ n: sql<number>`count(*)` }).from(users).where(and(isNull(users.deletedAt), eq(users.active, true))).get());
  const shiftCount = count(ctx.db.select({ n: sql<number>`count(*)` }).from(shifts).get());
  const dev = getDeviceSettings(ctx);
  const steps = [
    { key: 'items', done: itemCount > 0 },
    { key: 'users', done: userCount > 1 },
    { key: 'printer', done: !!dev.printerName },
    { key: 'backup', done: !!dev.backupDir && backupHistory(ctx, 20).some((b) => b.ok) },
    { key: 'cloud', done: enrolled },
    { key: 'shift', done: shiftCount > 0 },
  ] as const;
  return { steps, show: ctx.can('settings.manage') && !ctx.getLocal<boolean>(DISMISSED) && steps.some((s) => !s.done) };
}

/** "I don't need this": hides the checklist on this till. */
export function dismissSetupProgress(ctx: AppContext): void {
  ctx.require('settings.manage');
  ctx.setLocal(DISMISSED, true);
}
