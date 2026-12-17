/**
 * Create (or reset the password of) a dashboard owner login.
 *   pnpm --filter @azizpos/cloud create-owner azizadmin "Owner name"     (a username)
 *   pnpm --filter @azizpos/cloud create-owner owner@example.com "Name"   (an e-mail, older style)
 * The database connection string (Neon's DIRECT string) and the password are asked for with
 * hidden input, so neither ends up in shell history or on screen. For scripted use they can come
 * from DATABASE_URL_UNPOOLED (or DATABASE_URL) and OWNER_PASSWORD instead.
 * Afterwards it lists any other dashboard logins and asks whether to remove them (DECISIONS T74).
 */
import crypto from 'node:crypto';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import pg from 'pg';
import { hashPassword } from 'better-auth/crypto';

/**
 * Ask on the terminal; with `hidden`, typed characters are not echoed. A visible question goes
 * through readline itself: printed beforehand, readline redraws the line from column 0 and wipes it.
 */
async function ask(prompt, hidden) {
  if (hidden) process.stdout.write(prompt);
  const muted = new Writable({ write: (_chunk, _enc, done) => done() });
  const rl = readline.createInterface({ input: process.stdin, output: hidden ? muted : process.stdout, terminal: true });
  const answer = await new Promise((resolve) => rl.question(hidden ? '' : prompt, resolve));
  rl.close();
  if (hidden) process.stdout.write('\n');
  return answer.trim();
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const [login, name = 'Owner'] = process.argv.slice(2);
if (!login) fail('Usage: node scripts/create-owner.mjs <username or email> [name]');
const byEmail = login.includes('@');
// Same rule as Better Auth's username plugin: 3-30 of a-z 0-9 _ . (stored lower-case).
const username = byEmail ? null : login.toLowerCase();
if (username !== null && !/^[a-z0-9_.]{3,30}$/.test(username)) fail('A username is 3-30 letters, digits, _ or . (for example azizadmin).');
// Better Auth needs an e-mail on every user; a username login gets one that can never receive mail.
const email = byEmail ? login.toLowerCase() : `${username}@owner.azizpos.invalid`;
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
  const existing = await pool.query(username ? 'SELECT id FROM auth_user WHERE username = $1' : 'SELECT id FROM auth_user WHERE email = $1', [username ?? email]);
  const userId = existing.rows[0]?.id ?? crypto.randomUUID();
  if (!existing.rowCount) {
    await pool.query('INSERT INTO auth_user (id, name, email, email_verified, role, username, display_username) VALUES ($1, $2, $3, true, $4, $5, $6)', [userId, name, email, 'owner', username, username]);
  }
  await pool.query('DELETE FROM auth_account WHERE user_id = $1 AND provider_id = $2', [userId, 'credential']);
  await pool.query('INSERT INTO auth_account (id, account_id, provider_id, user_id, password) VALUES ($1, $2, $3, $4, $5)', [crypto.randomUUID(), userId, 'credential', userId, hash]);
  console.log(`Owner ${login} ${existing.rowCount ? 'password reset' : 'created'}.`);

  // Other logins (for example a placeholder made by mistake) can be removed here, after a yes.
  const others = (await pool.query('SELECT id, COALESCE(username, email) AS login FROM auth_user WHERE id <> $1 ORDER BY created_at', [userId])).rows;
  if (others.length && interactive) {
    const list = others.map((o) => o.login).join(', ');
    console.log(`Other dashboard logins: ${list}`);
    const yes = (await ask('Remove them? (y/N) ', false)).toLowerCase();
    if (yes === 'y' || yes === 'yes') {
      await pool.query('DELETE FROM auth_user WHERE id = ANY($1)', [others.map((o) => o.id)]);
      console.log(`Removed: ${list}.`);
    } else console.log('Kept them.');
  } else if (others.length) console.log(`Other dashboard logins remain: ${others.map((o) => o.login).join(', ')}.`);
} finally {
  await pool.end();
}
