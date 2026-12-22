/**
 * The form a user is working on right now (the open sale, the purchase being typed in), kept
 * in the local `drafts` table so it survives moving to another screen, logging out, a crash
 * or a power cut (DECISIONS T53). One row per user and kind; local only, never synced.
 *
 * Posting (or parking) removes the row in the SAME transaction as the posted document, so a
 * power cut can never bring back a sale that was already paid.
 */
import { eq } from 'drizzle-orm';
import { drafts } from '@azizpos/db/sqlite';
import type { AppContext } from './context';

export type CurrentKind = 'sale' | 'purchase' | 'stocktake';

const TYPE: Record<CurrentKind, string> = { sale: 'sales_current', purchase: 'purchase_current', stocktake: 'stocktake_current' };

export const currentDraftId = (kind: CurrentKind, userId: string) => `${TYPE[kind]}:${userId}`;

/** Save (or, with `null`, remove) the user's open form of this kind. */
export function saveCurrent(ctx: AppContext, kind: CurrentKind, data: Record<string, unknown> | null): void {
  const { userId } = ctx.requireSession();
  const id = currentDraftId(kind, userId);
  if (data === null) {
    ctx.db.delete(drafts).where(eq(drafts.id, id)).run();
    return;
  }
  const now = ctx.now();
  ctx.db
    .insert(drafts)
    .values({ id, type: TYPE[kind], userId, label: null, data, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: drafts.id, set: { data, updatedAt: now } })
    .run();
}

/** The user's open form of this kind, or null. */
export function loadCurrent(ctx: AppContext, kind: CurrentKind): { data: Record<string, unknown>; updatedAt: number } | null {
  const { userId } = ctx.requireSession();
  const d = ctx.db.select().from(drafts).where(eq(drafts.id, currentDraftId(kind, userId))).get();
  return d ? { data: d.data, updatedAt: d.updatedAt } : null;
}

/** Remove the user's open form of this kind; call inside the posting transaction. */
export function clearCurrent(ctx: AppContext, kind: CurrentKind): void {
  saveCurrent(ctx, kind, null);
}
