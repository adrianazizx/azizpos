/**
 * Apply drizzle-kit SQL migrations with Neon's DIRECT connection string.
 * Runs during the Vercel build (vercel.json buildCommand) and from CI.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';

// Preview builds come from unmerged pull requests: they must never change a shared database,
// even if a database variable reaches the Preview environment by mistake (DECISIONS T73).
if (process.env.VERCEL_ENV === 'preview') {
  console.log('Preview build: skipping migrations');
  process.exit(0);
}
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  console.log('No database URL: skipping migrations');
  process.exit(0);
}
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'drizzle');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await pool.query(`CREATE TABLE IF NOT EXISTS __migrations (tag text PRIMARY KEY, applied_at bigint NOT NULL)`);
  // Serialise concurrent builds (preview + production) on the same database.
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(424242)');
    for (const f of files) {
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      const tag = crypto.createHash('sha256').update(sql).digest('hex').slice(0, 16);
      if ((await client.query('SELECT 1 FROM __migrations WHERE tag = $1', [tag])).rowCount) continue;
      await client.query('BEGIN');
      for (const stmt of sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) await client.query(stmt);
      await client.query('INSERT INTO __migrations (tag, applied_at) VALUES ($1, $2)', [tag, Date.now()]);
      await client.query('COMMIT');
      console.log(`applied ${f}`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(424242)').catch(() => undefined);
    client.release();
  }
} finally {
  await pool.end();
}
