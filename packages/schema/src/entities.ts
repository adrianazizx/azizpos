import { z } from 'zod';
import { createInsertSchema } from 'drizzle-zod';
import { SYNCED_TABLES } from '@azizpos/db/sqlite';
import { INSERT_ONLY_ENTITIES } from '@azizpos/db/constants';

export const SYNCED_ENTITY_NAMES = Object.keys(SYNCED_TABLES) as [keyof typeof SYNCED_TABLES, ...(keyof typeof SYNCED_TABLES)[]];
export type EntityName = keyof typeof SYNCED_TABLES;

const insertOnly = new Set<string>(INSERT_ONLY_ENTITIES);
export function isInsertOnly(entity: string): boolean {
  return insertOnly.has(entity);
}

type AnySchema = z.ZodObject<z.ZodRawShape>;
const insertSchemas = new Map<string, AnySchema>();
for (const [name, table] of Object.entries(SYNCED_TABLES)) {
  insertSchemas.set(name, createInsertSchema(table) as unknown as AnySchema);
}

/** Validate a full row for an insert. Unknown keys are rejected. */
export function validateInsert(entity: string, payload: unknown): { ok: true; row: Record<string, unknown> } | { ok: false; error: string } {
  const schema = insertSchemas.get(entity);
  if (!schema) return { ok: false, error: `Unknown entity ${entity}` };
  const r = schema.strict().safeParse(payload);
  return r.success ? { ok: true, row: r.data as Record<string, unknown> } : { ok: false, error: z.prettifyError(r.error) };
}

/** Validate a field patch for an update: every key must be a column, values must fit it. */
export function validatePatch(entity: string, payload: unknown): { ok: true; row: Record<string, unknown> } | { ok: false; error: string } {
  const schema = insertSchemas.get(entity);
  if (!schema) return { ok: false, error: `Unknown entity ${entity}` };
  const r = schema.partial().strict().safeParse(payload);
  if (!r.success) return { ok: false, error: z.prettifyError(r.error) };
  const row = r.data as Record<string, unknown>;
  if ('id' in row) return { ok: false, error: 'A patch must not change the id' };
  return { ok: true, row };
}
