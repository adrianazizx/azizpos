/**
 * Create (or reset the password of) the dashboard owner account.
 *   DATABASE_URL=... node scripts/create-owner.mjs owner@example.com "Owner name"
 * The password is read from the OWNER_PASSWORD environment variable (never a CLI argument,
 * so it does not end up in shell history).
 */
import crypto from 'node:crypto';
import pg from 'pg';
import { hashPassword } from 'better-auth/crypto';

const [email, name = 'Owner'] = process.argv.slice(2);
const password = process.env.OWNER_PASSWORD;
if (!email || !password || password.length < 10) {
  console.error('Usage: OWNER_PASSWORD=<at least 10 characters> node scripts/create-owner.mjs <email> [name]');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL });
const hash = await hashPassword(password);
const existing = await pool.query('SELECT id FROM auth_user WHERE email = $1', [email.toLowerCase()]);
const userId = existing.rows[0]?.id ?? crypto.randomUUID();
if (!existing.rowCount) {
  await pool.query('INSERT INTO auth_user (id, name, email, email_verified, role) VALUES ($1, $2, $3, true, $4)', [userId, name, email.toLowerCase(), 'owner']);
}
await pool.query('DELETE FROM auth_account WHERE user_id = $1 AND provider_id = $2', [userId, 'credential']);
await pool.query('INSERT INTO auth_account (id, account_id, provider_id, user_id, password) VALUES ($1, $2, $3, $4, $5)', [crypto.randomUUID(), userId, 'credential', userId, hash]);
console.log(`Owner ${email} ${existing.rowCount ? 'password reset' : 'created'}.`);
await pool.end();
