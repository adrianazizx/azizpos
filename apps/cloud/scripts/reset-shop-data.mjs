/**
 * Fresh start: erase the shop from the cloud database (DECISIONS T78). For the switch from
 * testing to the real shop, never during normal work.
 *
 *   pnpm --filter @azizpos/cloud reset-shop-data -- --dry-run   (only shows what is there)
 *   pnpm --filter @azizpos/cloud reset-shop-data
 *
 * Empties every table except the dashboard logins (auth_*) and the migration record: all synced
 * shop data, the change log, sync conflicts, till registrations, enrolment codes and rate limits.
 * Sequences restart, so the next till starts the change log at 1. Asks for Neon's DIRECT
 * connection string with hidden input (or DATABASE_URL_UNPOOLED), shows the counts, and goes on
 * only when the shop's name is typed exactly. Manager logins are removed only after a second yes.
 *
 * Tills that were enrolled are refused afterwards ("not enrolled") and keep their own data; they
 * cannot re-upload their history. Start the real shop as "New shop" on its till, then enrol it.
 */
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** Tables a fresh start keeps: dashboard logins and the migration record. */
export const KEEP = ['auth_user', 'auth_session', 'auth_account', 'auth_verification', '__migrations'];
/** The sync server's advisory lock (packages/sync/src/server.ts ORG_LOCK_KEY): no push runs meanwhile. */
const ORG_LOCK_KEY = 0x417a697a;

const q = (ident) => `"${ident.replace(/"/g, '""')}"`;

/** What the cloud holds now: the shop's name and a few counts. */
export async function shopSummary(db) {
  const count = async (sql) => Number((await db.query(sql)).rows[0]?.n ?? 0);
  const name = (await db.query(`SELECT value FROM settings WHERE key = 'shop.nameAr' AND deleted_at IS NULL LIMIT 1`)).rows[0]?.value;
  return {
    name: name && typeof name === 'object' && 'v' in name ? String(name.v) : '',
    items: await count(`SELECT COUNT(*) AS n FROM items`),
    parties: await count(`SELECT COUNT(*) AS n FROM parties`),
    documents: await count(`SELECT COUNT(*) AS n FROM documents`),
    changes: await count(`SELECT COUNT(*) AS n FROM change_log`),
    tills: await count(`SELECT COUNT(*) AS n FROM device_credentials`),
    managers: await count(`SELECT COUNT(*) AS n FROM auth_user WHERE role <> 'owner'`),
    owners: await count(`SELECT COUNT(*) AS n FROM auth_user WHERE role = 'owner'`),
  };
}

/** Empty everything but `KEEP`, in one transaction; optionally remove manager logins too. Returns the tables emptied. */
export async function resetShopData(pool, opts = { removeManagers: false }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [ORG_LOCK_KEY]);
    const tables = (
      await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`)
    ).rows
      .map((r) => r.table_name)
      .filter((t) => !KEEP.includes(t));
    if (tables.length) await client.query(`TRUNCATE ${tables.map(q).join(', ')} RESTART IDENTITY`);
    if (opts.removeManagers) await client.query(`DELETE FROM auth_user WHERE role <> 'owner'`);
    await client.query('COMMIT');
    return tables;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/** Ask on the terminal; with `hidden`, typed characters are not echoed. */
async function ask(prompt, hidden) {
  if (hidden) process.stdout.write(prompt);
  const muted = new Writable({ write: (_chunk, _enc, done) => done() });
  const rl = readline.createInterface({ input: process.stdin, output: hidden ? muted : process.stdout, terminal: true });
  const answer = await new Promise((resolve) => rl.question(hidden ? '' : prompt, resolve));
  rl.close();
  if (hidden) process.stdout.write('\n');
  return answer.trim();
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const interactive = process.stdin.isTTY === true;
  let url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    if (!interactive) throw new Error('Set DATABASE_URL_UNPOOLED, or run this in a terminal to paste it.');
    url = await ask('Database connection string (Neon, direct; hidden): ', true);
  }
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('That is not a postgres:// connection string.');
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    const s = await shopSummary(pool);
    console.log(`Shop: ${s.name || '(no name)'}`);
    console.log(`  items ${s.items}, customers/suppliers ${s.parties}, documents ${s.documents}, changes ${s.changes}, tills ${s.tills}`);
    console.log(`  dashboard logins kept: ${s.owners} owner(s); ${s.managers} manager(s)`);
    if (dryRun) {
      console.log('Dry run: nothing erased.');
      return;
    }
    if (!interactive) throw new Error('Run this in a terminal: it asks you to confirm.');
    const word = s.name || 'ERASE';
    console.log(`\nThis ERASES the shop above from the cloud for good. Tills already enrolled will be refused.`);
    if ((await ask(`Type ${s.name ? 'the shop name' : 'ERASE'} to go on (${word}): `, false)) !== word) {
      console.log('Not confirmed: nothing erased.');
      return;
    }
    let removeManagers = false;
    if (s.managers > 0) {
      const yes = (await ask(`Also remove the ${s.managers} manager login(s)? (y/N) `, false)).toLowerCase();
      removeManagers = yes === 'y' || yes === 'yes';
    }
    const tables = await resetShopData(pool, { removeManagers });
    console.log(`Erased: ${tables.length} tables emptied${removeManagers ? ', manager logins removed' : ''}. Owner login(s) kept.`);
    console.log('Next: set up the shop\'s till as "New shop", then enrol it with a new code from Devices.');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
