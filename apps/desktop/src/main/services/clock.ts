/**
 * Clock guard (spec §2.6, DECISIONS T14). Device clocks are untrusted:
 *  - If the PC clock is EARLIER than the last document this till posted, posting is blocked
 *    until a manager confirms the date.
 *  - If, at the last sync, the PC clock differed from the server's by more than 15 minutes,
 *    posting is blocked too. This catches clocks set far AHEAD, which would otherwise stamp
 *    future dates and then block all later posting.
 * A confirmation lasts until the app restarts and is audited.
 */
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { documents } from '@azizpos/db/sqlite';
import type { AppContext, Approval } from './context';
import { AppError } from './errors';

const BACKWARD_TOLERANCE_MS = 5 * 60_000;
const SERVER_SKEW_TOLERANCE_MS = 15 * 60_000;

export interface ServerTimeReading {
  readonly serverTime: number;
  readonly localTime: number;
}

export type ClockStatus =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'behind_last_document'; readonly lastPostedAt: number; readonly now: number }
  | { readonly ok: false; readonly reason: 'server_skew'; readonly skewMs: number; readonly now: number };

let confirmedFor: { reason: string; at: number } | null = null;

export function lastPostedAt(ctx: AppContext): number | null {
  const id = ctx.identity();
  // Uses documents_origin_posted_idx: one index probe, whatever the size of the history.
  const r = ctx.db
    .select({ m: documents.postedAt })
    .from(documents)
    .where(and(eq(documents.originDeviceId, id.deviceId), isNotNull(documents.postedAt)))
    .orderBy(desc(documents.postedAt))
    .limit(1)
    .get();
  return r?.m ?? null;
}

export function checkClock(ctx: AppContext): ClockStatus {
  const now = ctx.now();
  const last = lastPostedAt(ctx);
  if (last !== null && now < last - BACKWARD_TOLERANCE_MS) {
    return { ok: false, reason: 'behind_last_document', lastPostedAt: last, now };
  }
  const reading = ctx.getLocal<ServerTimeReading>('serverTime');
  if (reading) {
    // At the last successful sync the till compared its clock with the server's.
    // A large difference means the PC clock is wrong; the next sync re-checks it.
    const skewMs = reading.localTime - reading.serverTime;
    if (Math.abs(skewMs) > SERVER_SKEW_TOLERANCE_MS) return { ok: false, reason: 'server_skew', skewMs, now };
  }
  return { ok: true };
}

/** Throw unless the clock is fine or a manager has confirmed it for this run. */
export function guardClock(ctx: AppContext): void {
  const s = checkClock(ctx);
  if (s.ok) return;
  if (confirmedFor && confirmedFor.reason === s.reason) return;
  throw new AppError('errors.clock_check', { reason: s.reason });
}

export function confirmClock(ctx: AppContext, approval?: Approval | null): void {
  ctx.require('clock.override', approval);
  const s = checkClock(ctx);
  if (s.ok) return;
  confirmedFor = { reason: s.reason, at: ctx.now() };
  ctx.audit('clock.confirmed', { details: { ...s }, approval: approval ?? null });
}

export function resetClockConfirmation(): void {
  confirmedFor = null;
}

/**
 * Date to stamp on a document. Never earlier than the last posted document, so ordering on
 * this till stays monotonic even after a confirmed backward clock.
 */
export function postingTime(ctx: AppContext): number {
  const now = ctx.now();
  const last = lastPostedAt(ctx);
  return last !== null && now < last ? last : now;
}

export function recordServerTime(ctx: AppContext, serverTime: number, localTime: number): void {
  ctx.setLocal('serverTime', { serverTime, localTime } satisfies ServerTimeReading);
}
