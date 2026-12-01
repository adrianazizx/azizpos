import { defineConfig } from 'drizzle-kit';

/**
 * Migrations run against Neon's DIRECT (non-pooled) connection string (spec §3).
 * DATABASE_URL_UNPOOLED is what the Neon-Vercel integration names it.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: '../../packages/db/src/pg/schema.ts',
  out: './drizzle',
  casing: 'snake_case',
  dbCredentials: { url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? '' },
});
