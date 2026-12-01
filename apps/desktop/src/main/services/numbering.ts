/**
 * Human-readable, collision-free document numbers: {device code}-{year}-{sequence}, with a
 * gapless counter per device, document type and year (spec §4). The number is taken inside
 * the posting transaction, so a failed or abandoned post never burns a number.
 */
import { and, eq } from 'drizzle-orm';
import { docCounters } from '@azizpos/db/sqlite';
import type { AppContext } from './context';

export function nextDocumentNumber(ctx: AppContext, type: string, docDate: number): string {
  const { deviceCode } = ctx.identity();
  const year = new Date(docDate).getFullYear();
  const where = and(eq(docCounters.deviceCode, deviceCode), eq(docCounters.type, type), eq(docCounters.year, year));
  const row = ctx.db.select().from(docCounters).where(where).get();
  const seq = row ? row.next : 1;
  if (row) ctx.db.update(docCounters).set({ next: seq + 1 }).where(where).run();
  else ctx.db.insert(docCounters).values({ deviceCode, type, year, next: seq + 1 }).run();
  return `${deviceCode}-${year}-${String(seq).padStart(6, '0')}`;
}
