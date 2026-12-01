/**
 * Postgres access for Vercel Functions (Fluid compute).
 * Uses Neon's POOLED connection string (DATABASE_URL) and attaches the pool so idle clients
 * are released before the function suspends (@vercel/functions attachDatabasePool).
 * Migrations use the direct string instead (see drizzle.config.ts and scripts/migrate.mjs).
 */
import { Pool } from 'pg';
import { attachDatabasePool } from '@vercel/functions';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '@azizpos/db/pg';

const globalForPool = globalThis as unknown as { azizPool?: Pool };

export function getPool(): Pool {
  if (!globalForPool.azizPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    const pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 10_000,
      // Neon may need a few seconds to wake a suspended compute.
      connectionTimeoutMillis: 15_000,
    });
    attachDatabasePool(pool);
    globalForPool.azizPool = pool;
  }
  return globalForPool.azizPool;
}

export function getDb() {
  return drizzle({ client: getPool(), schema, casing: 'snake_case' });
}
