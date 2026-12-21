/**
 * Before the browser test: the till-made shop must be there (run the desktop test first), and a
 * throwaway owner login is made with a random password that only this run knows.
 */
import crypto from 'node:crypto';
import pg from 'pg';
import { hashPassword } from 'better-auth/crypto';

export default async function globalSetup(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/azizpos_test', options: '-c search_path=cloud_dashboard_test', max: 1 });
  try {
    const items = await pool.query(`SELECT COUNT(*)::int AS n FROM items`).catch(() => ({ rows: [{ n: 0 }] }));
    if (!items.rows[0]?.n) throw new Error('No shop in schema cloud_dashboard_test: run `pnpm --filter @azizpos/desktop test cloud-dashboard` with TEST_DATABASE_URL first.');
    await pool.query(`DELETE FROM auth_user`);
    const password = crypto.randomBytes(18).toString('base64url');
    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO auth_user (id, name, email, email_verified, role, username, display_username) VALUES ($1, 'E2E Owner', 'e2e.owner@owner.azizpos.invalid', true, 'owner', 'e2e.owner', 'e2e.owner')`, [id]);
    await pool.query(`INSERT INTO auth_account (id, account_id, provider_id, user_id, password) VALUES ($1, $2, 'credential', $2, $3)`, [crypto.randomUUID(), id, await hashPassword(password)]);
    // The till's sales are at 09:00 UTC; from 21:00 UTC the shop (Damascus) is already on the next day.
    const day = await pool.query(
      `SELECT (to_timestamp(MAX(doc_date) / 1000.0) AT TIME ZONE 'Asia/Damascus')::date = (now() AT TIME ZONE 'Asia/Damascus')::date AS today FROM documents WHERE type = 'sales_invoice'`,
    );
    process.env.E2E_SALES_TODAY = day.rows[0]?.today ? '1' : '';
    const carton = await pool.query(`SELECT b.barcode, b.item_id FROM barcodes b JOIN item_units u ON u.id = b.unit_id WHERE NOT u.is_base LIMIT 1`);
    process.env.E2E_OWNER_PASSWORD = password;
    process.env.E2E_MANAGER_PASSWORD = crypto.randomBytes(18).toString('base64url');
    process.env.E2E_CARTON_BARCODE = carton.rows[0].barcode as string;
    process.env.E2E_CARTON_ITEM = carton.rows[0].item_id as string;
  } finally {
    await pool.end();
  }
}
