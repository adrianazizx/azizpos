/** Read-only queries for the dashboard. Money stays integer minor units until formatting. */
import { getPool } from './db';

const DAMASCUS_TZ = 'Asia/Damascus';

export async function todaySales() {
  const r = await getPool().query(
    `SELECT type, currency, COUNT(*)::int AS n, COALESCE(SUM(total),0)::bigint AS total, COALESCE(SUM(total_usd),0)::bigint AS usd, COALESCE(SUM(debt_usd),0)::bigint AS debt
       FROM documents
      WHERE type IN ('sales_invoice','sales_return')
        AND (to_timestamp(doc_date / 1000.0) AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date
      GROUP BY type, currency`,
    [DAMASCUS_TZ],
  );
  return r.rows.map((x) => ({ type: x.type as string, currency: x.currency as 'USD' | 'SYP', n: Number(x.n), total: Number(x.total), usd: Number(x.usd), debt: Number(x.debt) }));
}

export async function dailySales(days = 30) {
  const r = await getPool().query(
    `SELECT (to_timestamp(doc_date / 1000.0) AT TIME ZONE $1)::date::text AS day,
            SUM(CASE type WHEN 'sales_return' THEN -total_usd ELSE total_usd END)::bigint AS usd, COUNT(*)::int AS n
       FROM documents
      WHERE type IN ('sales_invoice','sales_return') AND doc_date >= (extract(epoch from now()) * 1000 - $2::bigint * 86400000)
      GROUP BY day ORDER BY day`,
    [DAMASCUS_TZ, days],
  );
  return r.rows.map((x) => ({ day: x.day as string, usd: Number(x.usd), n: Number(x.n) }));
}

export async function stockSummary() {
  const pool = getPool();
  const items = await pool.query(
    `SELECT i.code, i.name_ar, i.min_qty_e3, COALESCE(SUM(m.qty_e3),0)::bigint AS qty, COALESCE(SUM(m.cost_usd),0)::bigint AS value
       FROM items i LEFT JOIN stock_movements m ON m.item_id = i.id
      WHERE i.deleted_at IS NULL AND i.active
      GROUP BY i.id ORDER BY i.code`,
  );
  const rows = items.rows.map((x) => ({ code: x.code as string, name: x.name_ar as string, min: x.min_qty_e3 === null ? null : Number(x.min_qty_e3), qty: Number(x.qty), value: Number(x.value) }));
  return {
    value: rows.reduce((a, r) => a + r.value, 0),
    low: rows.filter((r) => r.min !== null && r.qty < r.min).slice(0, 200),
    negative: rows.filter((r) => r.qty < 0).slice(0, 200),
    count: rows.length,
  };
}

export async function partyBalances() {
  const r = await getPool().query(
    `SELECT p.name_ar AS name, a.role AS role, jl.currency AS currency, SUM(jl.amount)::bigint AS amount
       FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id JOIN parties p ON p.id = jl.party_id
      WHERE a.role IN ('receivable','payable')
      GROUP BY p.id, p.name_ar, a.role, jl.currency HAVING SUM(jl.amount) <> 0
      ORDER BY a.role, ABS(SUM(jl.amount)) DESC LIMIT 500`,
  );
  return r.rows.map((x) => ({ name: x.name as string, role: x.role as 'receivable' | 'payable', currency: x.currency as 'USD' | 'SYP', amount: Number(x.amount) }));
}

export async function rates(limit = 50) {
  const r = await getPool().query(
    `SELECT r.rate_e4, r.effective_at, r.note, u.display_name FROM exchange_rates r LEFT JOIN users u ON u.id = r.set_by WHERE r.kind = 'single' ORDER BY r.effective_at DESC LIMIT $1`,
    [limit],
  );
  return r.rows.map((x) => ({ rateE4: Number(x.rate_e4), at: Number(x.effective_at), note: x.note as string | null, by: x.display_name as string | null }));
}

export async function devices() {
  const r = await getPool().query(`SELECT * FROM device_credentials ORDER BY code`);
  return r.rows.map((x) => ({
    deviceId: x.device_id as string,
    name: x.name as string,
    code: x.code as string,
    lastSeenAt: x.last_seen_at === null ? null : Number(x.last_seen_at),
    lastPushAt: x.last_push_at === null ? null : Number(x.last_push_at),
    pending: Number(x.pending_reported),
    revokedAt: x.revoked_at === null ? null : Number(x.revoked_at),
    appVersion: x.app_version as string | null,
  }));
}

export async function conflicts() {
  const r = await getPool().query(`SELECT kind, entity, entity_id, details, created_at, resolved_at FROM sync_conflicts ORDER BY created_at DESC LIMIT 200`);
  return r.rows.map((x) => ({ kind: x.kind as string, entity: x.entity as string, entityId: x.entity_id as string, details: x.details as Record<string, unknown> | null, at: Number(x.created_at), resolved: x.resolved_at !== null }));
}

export async function shopSettings(): Promise<{ sypUnit: 'new' | 'old'; name: string }> {
  const r = await getPool().query(`SELECT key, value FROM settings WHERE key IN ('currency.sypUnit','shop.nameAr') AND deleted_at IS NULL`);
  const get = (k: string) => {
    const v = r.rows.find((x) => x.key === k)?.value as { v?: unknown } | undefined;
    return v && typeof v === 'object' && 'v' in v ? v.v : v;
  };
  return { sypUnit: get('currency.sypUnit') === 'old' ? 'old' : 'new', name: (get('shop.nameAr') as string | undefined) ?? '' };
}
