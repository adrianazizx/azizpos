/**
 * A customer's (or supplier's) page (DECISIONS T65): who they are, what they owe, what they bought
 * and paid, their invoices and vouchers. Read-only; any logged-in user, like the statement.
 */
import type { PartyItemRow, PartyOverview, PartyTrade } from '../../shared/parties';
import type { AppContext } from './context';
import { getParty } from './parties';
import { documentRows, isReturnType, withPaid, type ListedDocument } from './documents';
import { LINE_USD } from './sqlparts';

/** More than this many invoices: the newest are listed, the totals still cover all of them. */
const MAX_LISTED = 2000;

function trade(docs: readonly ListedDocument[], vouchers: readonly ListedDocument[], types: readonly [string, string], ledger: 'receivable' | 'payable'): PartyTrade {
  let invoices = 0;
  let returns = 0;
  let netUsd = 0;
  let tillUsd = 0;
  let lastDate: number | null = null;
  for (const d of docs) {
    if (!types.includes(d.type)) continue;
    const ret = isReturnType(d.type);
    const s = ret ? -1 : 1;
    if (ret) returns += 1;
    else {
      invoices += 1;
      lastDate = Math.max(lastDate ?? 0, d.date);
    }
    netUsd += s * d.totalUsd;
    tillUsd += s * d.paidUsd;
  }
  // A receipt settles a receivable, a payment a payable; the other kind on the same ledger reverses it.
  const forward = ledger === 'receivable' ? 'receipt_voucher' : 'payment_voucher';
  let vouchersUsd = 0;
  for (const v of vouchers) {
    const onLedger = v.ledger ? v.ledger === ledger : v.type === forward;
    if (onLedger) vouchersUsd += v.type === forward ? v.paidUsd : -v.paidUsd;
  }
  return { invoices, returns, netUsd, tillUsd, vouchersUsd, lastDate };
}

function items(ctx: AppContext, partyId: string, types: readonly [string, string]): PartyItemRow[] {
  const back = `CASE d.type WHEN '${types[1]}' THEN -1 ELSE 1 END`;
  return ctx.sqlite
    .prepare(
      `SELECT dl.item_id AS itemId, i.code AS code, i.name_ar AS nameAr, i.name_en AS nameEn,
              COALESCE((SELECT u.name_ar FROM item_units u WHERE u.item_id = dl.item_id AND u.is_base = 1 LIMIT 1), '') AS unitNameAr,
              SUM(${back} * dl.base_qty_e3) AS qtyE3,
              COUNT(DISTINCT CASE d.type WHEN '${types[0]}' THEN d.id END) AS invoices,
              SUM(${back} * ${LINE_USD}) AS usd,
              MAX(d.doc_date) AS lastDate
         FROM document_lines dl
         JOIN documents d ON d.id = dl.document_id
         JOIN items i ON i.id = dl.item_id
        WHERE d.party_id = ? AND d.status = 'posted' AND d.type IN (?, ?)
        GROUP BY dl.item_id
        ORDER BY usd DESC, lastDate DESC`,
    )
    .all(partyId, types[0], types[1]) as PartyItemRow[];
}

export function partyOverview(ctx: AppContext, partyId: string): PartyOverview {
  ctx.requireSession();
  const p = getParty(ctx, partyId);
  const docs = documentRows(ctx, { types: ['sales_invoice', 'sales_return', 'purchase_invoice', 'purchase_return'], partyId });
  const vouchers = documentRows(ctx, { types: ['receipt_voucher', 'payment_voucher'], partyId });
  const dates = [...docs, ...vouchers].map((d) => d.date);
  return {
    party: {
      id: p.id,
      code: p.code,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      kind: p.kind,
      phone: p.phone,
      address: p.address,
      notes: p.notes,
      creditLimitUsd: p.creditLimitUsd,
      defaultPriceLevelId: p.defaultPriceLevelId,
      defaultCurrency: p.defaultCurrency,
      active: p.active,
      balances: p.balances,
    },
    firstDate: dates.length ? Math.min(...dates) : null,
    lastDate: dates.length ? Math.max(...dates) : null,
    sales: trade(docs, vouchers, ['sales_invoice', 'sales_return'], 'receivable'),
    purchases: trade(docs, vouchers, ['purchase_invoice', 'purchase_return'], 'payable'),
    documents: withPaid(ctx, docs.slice(0, MAX_LISTED)),
    vouchers: withPaid(ctx, vouchers.slice(0, MAX_LISTED)),
    itemsSold: items(ctx, partyId, ['sales_invoice', 'sales_return']),
    // What a supplier was paid per item is a cost.
    itemsBought: ctx.can('cost.view') ? items(ctx, partyId, ['purchase_invoice', 'purchase_return']) : [],
  };
}
