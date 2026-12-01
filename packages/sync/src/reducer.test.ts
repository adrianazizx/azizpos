import { describe, expect, it } from 'vitest';
import { decide, naturalKey } from './reducer';

const base = { branchId: 'b1', createdAt: 1, createdBy: null, originDeviceId: 'd1', updatedAt: 1, deletedAt: null, serverSeq: null };
const item = { ...base, id: 'i1', code: 'A1', nameAr: 'صابون', nameEn: null, categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null };
const rate = { ...base, id: 'r1', kind: 'single', rateE4: 1_150_000, effectiveAt: 1, setBy: 'u1', note: null };

describe('reducer', () => {
  it('inserts a new row and stamps the server sequence', () => {
    const d = decide({ change: { entity: 'items', entityId: 'i1', op: 'insert', payload: item }, existing: null, serverSeq: 7 });
    expect(d).toEqual({ kind: 'insert', row: { ...item, serverSeq: 7 } });
  });
  it('rejects invalid payloads and mismatched ids', () => {
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'insert', payload: { ...item, bogus: 1 } }, existing: null, serverSeq: 1 }).kind).toBe('reject');
    expect(decide({ change: { entity: 'items', entityId: 'zz', op: 'insert', payload: item }, existing: null, serverSeq: 1 }).kind).toBe('reject');
    expect(decide({ change: { entity: 'nope' as never, entityId: 'i1', op: 'insert', payload: item }, existing: null, serverSeq: 1 }).kind).toBe('reject');
  });
  it('insert-only: identical replay is ignored, different content is rejected, updates and deletes are rejected', () => {
    const existing = { ...rate, serverSeq: 3 };
    expect(decide({ change: { entity: 'exchange_rates', entityId: 'r1', op: 'insert', payload: rate }, existing, serverSeq: 9 }).kind).toBe('ignore');
    expect(decide({ change: { entity: 'exchange_rates', entityId: 'r1', op: 'insert', payload: { ...rate, rateE4: 1 } }, existing, serverSeq: 9 }).kind).toBe('reject');
    expect(decide({ change: { entity: 'exchange_rates', entityId: 'r1', op: 'update', payload: { rateE4: 1 } }, existing, serverSeq: 9 }).kind).toBe('reject');
    expect(decide({ change: { entity: 'exchange_rates', entityId: 'r1', op: 'delete', payload: { deletedAt: 5 } }, existing, serverSeq: 9 }).kind).toBe('reject');
  });
  it('master data: last writer wins per field, identity fields untouched', () => {
    const d = decide({ change: { entity: 'items', entityId: 'i1', op: 'update', payload: { nameAr: 'جديد', updatedAt: 5, originDeviceId: 'x' } }, existing: item, serverSeq: 9 });
    expect(d).toEqual({ kind: 'update', patch: { nameAr: 'جديد', updatedAt: 5, serverSeq: 9 } });
  });
  it('drops identity columns from a patch', () => {
    const d = decide({ change: { entity: 'items', entityId: 'i1', op: 'update', payload: { nameAr: 'جديد', updatedAt: 5, createdAt: 99 } }, existing: item, serverSeq: 9 });
    expect(d).toEqual({ kind: 'update', patch: { nameAr: 'جديد', updatedAt: 5, serverSeq: 9 } });
  });
  it('protected local fields are kept', () => {
    const d = decide({ change: { entity: 'items', entityId: 'i1', op: 'update', payload: { nameAr: 'x', taxBps: 5, updatedAt: 5 } }, existing: item, serverSeq: 9, protectedFields: new Set(['nameAr']) });
    expect(d).toEqual({ kind: 'update', patch: { taxBps: 5, updatedAt: 5, serverSeq: 9 } });
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'update', payload: { nameAr: 'x' } }, existing: item, serverSeq: 9, protectedFields: 'all' }).kind).toBe('ignore');
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'update', payload: { nameAr: 'x' } }, existing: item, serverSeq: 9, protectedFields: new Set(['nameAr']) }).kind).toBe('ignore');
  });
  it('a repeated master insert merges as an update; update/delete of a missing row is rejected', () => {
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'insert', payload: { ...item, nameAr: 'ب' } }, existing: item, serverSeq: 2 }).kind).toBe('update');
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'update', payload: { nameAr: 'x' } }, existing: null, serverSeq: 2 }).kind).toBe('reject');
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'update', payload: { nameAr: 5 } }, existing: item, serverSeq: 2 }).kind).toBe('reject');
  });
  it('soft deletes', () => {
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'delete', payload: { deletedAt: 50 } }, existing: item, serverSeq: 2 })).toEqual({
      kind: 'update',
      patch: { deletedAt: 50, updatedAt: 50, serverSeq: 2 },
    });
    expect(decide({ change: { entity: 'items', entityId: 'i1', op: 'delete', payload: {} }, existing: item, serverSeq: 2 }).kind).toBe('reject');
  });
  it('natural keys', () => {
    expect(naturalKey('barcodes', { barcode: '123' })).toEqual({ field: 'barcode', value: '123' });
    expect(naturalKey('items', { code: '' })).toBeNull();
    expect(naturalKey('documents', { code: 'x' })).toBeNull();
  });
});
