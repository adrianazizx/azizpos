/**
 * Create (or reset the password of) the dashboard owner account.
 *   pnpm --filter @azizpos/cloud create-owner owner@example.com "Owner name"
 * The database connection string (Neon's DIRECT string) and the password are asked for with
 * hidden input, so neither ends up in shell history or on screen. For scripted use they can come
 * from DATABASE_URL_UNPOOLED (or DATABASE_URL) and OWNER_PASSWORD instead.
 */
import crypto from 'node:crypto';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import pg from 'pg';
import { hashPassword } from 'better-auth/crypto';

/** Ask on the terminal; with `hidden`, typed characters are not echoed. */
async function ask(prompt, hidden) {
  process.stdout.write(prompt);
  const muted = new Writable({ write: (_chunk, _enc, done) => done() });
  const rl = readline.createInterface({ input: process.stdin, output: hidden ? muted : process.stdout, terminal: true });
  const answer = await new Promise((resolve) => rl.question('', resolve));
  rl.close();
  if (hidden) process.stdout.write('\n');
  return answer.trim();
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const [email, name = 'Owner'] = process.argv.slice(2);
if (!email || !email.includes('@')) fail('Usage: node scripts/create-owner.mjs <email> [name]');
const interactive = process.stdin.isTTY === true;

let url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  if (!interactive) fail('Set DATABASE_URL_UNPOOLED, or run this in a terminal to paste it.');
  url = await ask('Database connection string (Neon, direct; hidden): ', true);
}
if (!/^postgres(ql)?:\/\//.test(url)) fail('That is not a postgres:// connection string.');

let password = process.env.OWNER_PASSWORD;
if (!password) {
  if (!interactive) fail('Set OWNER_PASSWORD, or run this in a terminal to type it.');
  password = await ask('Owner password (at least 10 characters; hidden): ', true);
  if (password !== (await ask('Type it again: ', true))) fail('The two passwords differ.');
}
if (password.length < 10) fail('The password needs at least 10 characters.');

const pool = new pg.Pool({ connectionString: url });
try {
  const hash = await hashPassword(password);
  const existing = await pool.query('SELECT id FROM auth_user WHERE email = $1', [email.toLowerCase()]);
  const userId = existing.rows[0]?.id ?? crypto.randomUUID();
  if (!existing.rowCount) {
    await pool.query('INSERT INTO auth_user (id, name, email, email_verified, role) VALUES ($1, $2, $3, true, $4)', [userId, name, email.toLowerCase(), 'owner']);
  }
  await pool.query('DELETE FROM auth_account WHERE user_id = $1 AND provider_id = $2', [userId, 'credential']);
  await pool.query('INSERT INTO auth_account (id, account_id, provider_id, user_id, password) VALUES ($1, $2, $3, $4, $5)', [crypto.randomUUID(), userId, 'credential', userId, hash]);
  console.log(`Owner ${email} ${existing.rowCount ? 'password reset' : 'created'}.`);
} finally {
  await pool.end();
}
