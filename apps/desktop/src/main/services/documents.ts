/**
 * Posted documents read back for display: one document in full (the "open an invoice" view:
 * header, item lines or account lines, payments, linked documents) and lists of invoices
 * (the Invoices screen, a customer's page). Read-only: posted history is never changed here.
 */
import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  cashBoxes,
  documentLines,
  documentPayments,
  documents,
  itemUnits,
  items,
  parties,
  users,
} from '@azizpos/db/sqlite';
import { cashRound, convert, costPerBaseUnit, normalizeArabic, type Currency, type Money } from '@azizpos/core';
import { isReversible, type DocumentDetail, type DocumentListResult, type DocumentListRow, type DocumentPayStatus, type DocumentRef } from '../../shared/documents';
import type { AppContext } from './context';
import { AppError } from './errors';
import { getShopSettings } from './settings';
import { splitSerials } from './tracking';

/** Documents whose lines bring stock in at a cost (or, for a purchase return, take it back out). */
const STOCK_IN_TYPES = new Set(['purchase_invoice', 'purchase_return', 'opening_stock']);

const ref = (d: typeof documents.$inferSelect): DocumentRef => ({
  id: d.id,
  type: d.type,
  number: d.number,
  date: d.docDate,
  currency: d.currency,
  total: d.total,
});

export function documentDetail(ctx: AppContext, id: string): DocumentDetail {
  ctx.requireSession();
  const doc = ctx.db.select().from(documents).where(eq(documents.id, id)).get();
  if (!doc || doc.status !== 'posted') throw new AppError('errors.not_found');

  const lines = ctx.db
    .select()
    .from(documentLines)
    .where(eq(documentLines.documentId, doc.id))
    .orderBy(documentLines.lineNo)
    .all();
  const ids = (pick: (l: (typeof lines)[number]) => string | null) => [
    ...new Set(lines.map(pick).filter((x): x is string => !!x)),
  ];
  const itemIds = ids((l) => l.itemId);
  const unitIds = ids((l) => l.unitId);
  const accountIds = ids((l) => l.accountId);
  const partyIds = [...new Set([...ids((l) => l.partyId), ...(doc.partyId ? [doc.partyId] : [])])];
  const itemRows = itemIds.length
    ? ctx.db.select().from(items).where(inArray(items.id, itemIds)).all()
    : [];
  const unitRows = unitIds.length
    ? ctx.db.select().from(itemUnits).where(inArray(itemUnits.id, unitIds)).all()
    : [];
  const accountRows = accountIds.length
    ? ctx.db.select().from(accounts).where(inArray(accounts.id, accountIds)).all()
    : [];
  const partyRows = partyIds.length
    ? ctx.db.select().from(parties).where(inArray(parties.id, partyIds)).all()
    : [];
  const pays = ctx.db
    .select()
    .from(documentPayments)
    .where(eq(documentPayments.documentId, doc.id))
    .all();
  const boxIds = [...new Set(pays.map((p) => p.cashBoxId))];
  const boxRows = boxIds.length
    ? ctx.db.select().from(cashBoxes).where(inArray(cashBoxes.id, boxIds)).all()
    : [];
  const user = ctx.db.select().from(users).where(eq(users.id, doc.userId)).get();
  const party = doc.partyId ? partyRows.find((p) => p.id === doc.partyId) : undefined;
  // What each line cost in dollars: the cost-view permission only (T51, T68).
  const showCost = STOCK_IN_TYPES.has(doc.type) && ctx.can('cost.view');
  const supplierNo = doc.data?.['supplierInvoiceNo'];

  const returnDocs = ctx.db
    .select()
    .from(documents)
    .where(and(eq(documents.originalDocumentId, doc.id), eq(documents.status, 'posted')))
    .orderBy(documents.docDate)
    .all();
  const returnedByLine = new Map<string, number>();
  if (returnDocs.length) {
    const returnLines = ctx.db
      .select()
      .from(documentLines)
      .where(
        inArray(
          documentLines.documentId,
          returnDocs.map((d) => d.id),
        ),
      )
      .all();
    for (const l of returnLines)
      if (l.originalLineId)
        returnedByLine.set(l.originalLineId, (returnedByLine.get(l.originalLineId) ?? 0) + l.qtyE3);
  }
  const original = doc.originalDocumentId
    ? ctx.db.select().from(documents).where(eq(documents.id, doc.originalDocumentId)).get()
    : undefined;

  // A manual entry, a transfer or an exchange has no document lines: its journal entry is what it did.
  const entryLines =
    lines.length === 0
      ? (ctx.sqlite
          .prepare(
            `SELECT jl.id AS id, a.name_ar AS nameAr, a.name_en AS nameEn, cb.name_ar AS boxAr, cb.name_en AS boxEn, p.name_ar AS party, jl.currency AS currency, jl.amount AS amount, jl.memo AS memo
               FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
               LEFT JOIN cash_boxes cb ON cb.id = jl.cash_box_id LEFT JOIN parties p ON p.id = jl.party_id
              WHERE je.document_id = ? AND jl.amount <> 0 ORDER BY jl.line_no`,
          )
          .all(doc.id) as { id: string; nameAr: string; nameEn: string | null; boxAr: string | null; boxEn: string | null; party: string | null; currency: Currency; amount: number; memo: string | null }[])
      : [];

  const other: 'USD' | 'SYP' = doc.currency === 'USD' ? 'SYP' : 'USD';
  const otherExact = convert({ currency: doc.currency, minor: doc.total }, other, doc.rateE4);
  const otherTotal =
    other === 'SYP'
      ? cashRound(otherExact, getShopSettings(ctx)['currency.cashRounding'], 'in')
      : otherExact;
  const accountRowsOut = lines
    .filter((l) => !l.itemId && (l.accountId || l.partyId) && l.amount !== 0)
    .map((l) => {
      const a = accountRows.find((x) => x.id === l.accountId);
      const p = partyRows.find((x) => x.id === l.partyId);
      return {
        id: l.id,
        accountNameAr: a?.nameAr ?? null,
        accountNameEn: a?.nameEn ?? null,
        partyName: p?.nameAr ?? null,
        currency: l.currency,
        amount: l.amount,
        memo: l.notes,
      };
    });

  return {
    id: doc.id,
    type: doc.type,
    number: doc.number,
    date: doc.docDate,
    currency: doc.currency,
    rateE4: doc.rateE4,
    userName: user?.displayName ?? '',
    party: party
      ? { id: party.id, code: party.code, nameAr: party.nameAr, nameEn: party.nameEn, phone: party.phone }
      : null,
    itemLines: lines
      .filter((l) => l.itemId)
      .map((l) => {
        const it = itemRows.find((i) => i.id === l.itemId);
        return {
          id: l.id,
          itemId: l.itemId as string,
          code: it?.code ?? '',
          nameAr: it?.nameAr ?? '',
          nameEn: it?.nameEn ?? null,
          unitNameAr: unitRows.find((u) => u.id === l.unitId)?.nameAr ?? '',
          qtyE3: l.qtyE3,
          unitPriceE4: l.unitPriceE4,
          lineDiscount: l.lineDiscount,
          net: l.net,
          tax: l.tax,
          batchNo: l.batchNo,
          expiryDate: l.expiryDate,
          serials: splitSerials(l.serialNo),
          returnedQtyE3: returnedByLine.get(l.id) ?? 0,
          cost: showCost ? { usd: l.costUsd, unitE4: costPerBaseUnit(l.costUsd, l.qtyE3)?.e4 ?? 0 } : null,
        };
      }),
    accountLines: accountRowsOut.length
      ? accountRowsOut
      : entryLines.map((l) => ({ id: l.id, accountNameAr: l.boxAr ?? l.nameAr, accountNameEn: l.boxEn ?? l.nameEn, partyName: l.party, currency: l.currency, amount: l.amount, memo: l.memo })),
    gross: doc.gross,
    discounts: doc.lineDiscounts + doc.invoiceDiscount,
    tax: doc.tax,
    total: doc.total,
    totalUsd: doc.totalUsd,
    otherTotal,
    payments: pays.map((p) => {
      const b = boxRows.find((x) => x.id === p.cashBoxId);
      return {
        kind: p.kind,
        cashBoxNameAr: b?.nameAr ?? '',
        cashBoxNameEn: b?.nameEn ?? '',
        money: { currency: p.currency, minor: p.amount },
      };
    }),
    debt:
      doc.debtAmount && doc.debtCurrency
        ? { currency: doc.debtCurrency, minor: doc.debtAmount }
        : null,
    notes: doc.notes,
    supplierInvoiceNo: supplierNo === undefined || supplierNo === null || supplierNo === '' ? null : String(supplierNo),
    original: original ? ref(original) : null,
    returns: returnDocs.map(ref),
    reversible: isReversible(doc.type) && !doc.originalDocumentId && returnDocs.length === 0,
  };
}

/* ---------------- Invoice lists ---------------- */

const SALES_TYPES = ['sales_invoice', 'sales_return'] as const;

/**
 * Which way cash moves for the document to be settled, so `paid` reads positive: +1 when the shop
 * receives (a sale, a purchase return, a receipt), -1 when it pays out.
 */
const CASH_SIGN: Record<string, 1 | -1> = { sales_invoice: 1, sales_return: -1, purchase_invoice: -1, purchase_return: 1, receipt_voucher: 1, payment_voucher: -1 };
/** Returns count against their invoices in totals. */
export const isReturnType = (type: string) => type === 'sales_return' || type === 'purchase_return';

/**
 * Cash in (+) or out (-) of one payment row. Sales documents store both rows as magnitudes ("tender
 * in, change out", returns negated); purchases and vouchers store the signed cash flow
 * (see `invoicePayment` in sales.ts, `postPurchaseDocument`, `postSettlementVoucher`).
 */
const cashIn = (type: string, kind: string, v: number) => ((type === 'sales_invoice' || type === 'sales_return') && kind === 'change' ? -v : v);

/** An amount valued in another currency at the payment's rate, sign kept (as `valueIn` in sales.ts). */
function valueIn(m: Money, c: Currency, rateE4: number): number {
  if (m.currency === c) return m.minor;
  const v = convert({ currency: m.currency, minor: Math.abs(m.minor) }, c, rateE4).minor;
  return m.minor < 0 ? -v : v;
}

interface RawRow {
  id: string;
  type: string;
  number: string | null;
  date: number;
  currency: Currency;
  total: number;
  totalUsd: number;
  debtCurrency: Currency | null;
  debtAmount: number;
  debtUsd: number;
  partyId: string | null;
  partyCode: string | null;
  partyNameAr: string | null;
  partyNameEn: string | null;
  partyPhone: string | null;
  userName: string | null;
  itemCount: number;
  returnsCount: number;
  originalNumber: string | null;
  cashUsd: number;
  ledger: string | null;
}

/** A listed document before `paid` is worked out in its own currency (only for the rows shown). */
export type ListedDocument = Omit<DocumentListRow, 'paid'> & { readonly ledger: string | null };

/** Posted documents of some types, newest first, with what was paid and left on account. */
export function documentRows(ctx: AppContext, where: { types: readonly string[]; from?: number | null; to?: number | null; partyId?: string | null; onAccount?: boolean; ids?: readonly string[]; limit?: number }): ListedDocument[] {
  const args: (string | number)[] = [...where.types];
  let filter = `d.status = 'posted' AND d.type IN (${where.types.map(() => '?').join(', ')})`;
  if (where.from !== null && where.from !== undefined) {
    filter += ' AND d.doc_date >= ?';
    args.push(where.from);
  }
  if (where.to !== null && where.to !== undefined) {
    filter += ' AND d.doc_date <= ?';
    args.push(where.to);
  }
  if (where.partyId) {
    filter += ' AND d.party_id = ?';
    args.push(where.partyId);
  }
  if (where.onAccount) filter += ' AND d.debt_amount <> 0';
  if (where.ids) {
    if (where.ids.length === 0) return [];
    filter += ` AND d.id IN (${where.ids.map(() => '?').join(', ')})`;
    args.push(...where.ids);
  }
  if (where.limit) args.push(where.limit);
  const rows = ctx.sqlite
    .prepare(
      `SELECT d.id AS id, d.type AS type, d.number AS number, d.doc_date AS date, d.currency AS currency, d.total AS total, d.total_usd AS totalUsd,
              d.debt_currency AS debtCurrency, d.debt_amount AS debtAmount, d.debt_usd AS debtUsd,
              d.party_id AS partyId, pa.code AS partyCode, pa.name_ar AS partyNameAr, pa.name_en AS partyNameEn, pa.phone AS partyPhone,
              u.display_name AS userName, o.number AS originalNumber, json_extract(d.data, '$.ledger') AS ledger,
              (SELECT COUNT(*) FROM document_lines dl WHERE dl.document_id = d.id AND dl.item_id IS NOT NULL) AS itemCount,
              COALESCE(rc.n, 0) AS returnsCount,
              COALESCE((SELECT SUM(CASE WHEN d.type IN ('sales_invoice','sales_return') AND p.kind = 'change' THEN -p.usd ELSE p.usd END)
                          FROM document_payments p WHERE p.document_id = d.id), 0) AS cashUsd
         FROM documents d
         LEFT JOIN parties pa ON pa.id = d.party_id
         LEFT JOIN users u ON u.id = d.user_id
         LEFT JOIN documents o ON o.id = d.original_document_id
         LEFT JOIN (SELECT original_document_id AS oid, COUNT(*) AS n FROM documents
                     WHERE original_document_id IS NOT NULL AND status = 'posted' GROUP BY original_document_id) rc ON rc.oid = d.id
        WHERE ${filter}
        ORDER BY d.doc_date DESC, d.rowid DESC${where.limit ? ' LIMIT ?' : ''}`,
    )
    .all(...args) as RawRow[];
  return rows.map((r) => {
    const sign = CASH_SIGN[r.type] ?? 1;
    const paidUsd = sign * r.cashUsd || 0; // never -0
    const debtUsd = Math.abs(r.debtUsd);
    return {
      id: r.id,
      type: r.type,
      number: r.number,
      date: r.date,
      currency: r.currency,
      total: r.total,
      totalUsd: r.totalUsd,
      paidUsd,
      debt: r.debtAmount && r.debtCurrency ? { currency: r.debtCurrency, minor: Math.abs(r.debtAmount) } : null,
      debtUsd,
      party: r.partyId ? { id: r.partyId, code: r.partyCode ?? '', nameAr: r.partyNameAr ?? '', nameEn: r.partyNameEn, phone: r.partyPhone } : null,
      userName: r.userName ?? '',
      itemCount: r.itemCount,
      returnsCount: r.returnsCount,
      originalNumber: r.originalNumber,
      status: payStatus(r.type, paidUsd, r.debtAmount),
      ledger: r.ledger,
    };
  });
}

function payStatus(type: string, paidUsd: number, debtAmount: number): DocumentPayStatus {
  if (type === 'receipt_voucher' || type === 'payment_voucher') return 'none';
  if (debtAmount === 0) return 'paid';
  return paidUsd !== 0 ? 'partial' : 'credit';
}

/** `paid` in each document's own currency, from its payment rows (each at its own rate). */
export function withPaid(ctx: AppContext, rows: readonly ListedDocument[]): DocumentListRow[] {
  const byDoc = new Map<string, (typeof documentPayments.$inferSelect)[]>();
  for (let i = 0; i < rows.length; i += 500) {
    const ids = rows.slice(i, i + 500).map((r) => r.id);
    for (const p of ctx.db.select().from(documentPayments).where(inArray(documentPayments.documentId, ids)).all()) byDoc.set(p.documentId, [...(byDoc.get(p.documentId) ?? []), p]);
  }
  return rows.map(({ ledger: _ledger, ...r }) => {
    let cash = 0;
    for (const p of byDoc.get(r.id) ?? []) {
      // A USD document uses the stored USD equivalents, as the books do.
      const v = p.currency === r.currency ? p.amount : r.currency === 'USD' ? p.usd : valueIn({ currency: p.currency, minor: p.amount }, r.currency, p.rateE4);
      cash += cashIn(r.type, p.kind, v);
    }
    return { ...r, paid: (CASH_SIGN[r.type] ?? 1) * cash || 0 };
  });
}

export const listInput = z.object({
  from: z.number().int().nullable().optional(),
  to: z.number().int().nullable().optional(),
  kind: z.enum(['all', 'sales_invoice', 'sales_return']).default('all'),
  /** Invoice number, customer name or code, or phone (digits compared on their own). */
  query: z.string().trim().max(80).nullable().optional(),
  /** Only documents that left something on (or took something off) the customer's account. */
  onAccount: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).default(500),
});

/**
 * The Invoices screen: sales invoices and returns, newest first. Anyone who sells or views reports
 * (DECISIONS T65). Totals cover every match, also past `limit`.
 */
export function listDocuments(ctx: AppContext, raw: unknown): DocumentListResult {
  ctx.requireSession();
  if (!ctx.can('sale.create')) ctx.require('reports.view');
  const p = listInput.parse(raw ?? {});
  const all = documentRows(ctx, { types: p.kind === 'all' ? SALES_TYPES : [p.kind], from: p.from, to: p.to, onAccount: p.onAccount });
  const q = normalizeArabic(p.query ?? '');
  // Phone numbers are typed with or without spaces and dashes: compare digits only (as listParties).
  const qDigits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  const matched = q
    ? all.filter((r) => normalizeArabic(`${r.number ?? ''} ${r.party?.code ?? ''} ${r.party?.nameAr ?? ''} ${r.party?.nameEn ?? ''} ${r.party?.phone ?? ''}`).includes(q) || (qDigits.length >= 3 && normalizeArabic(r.party?.phone ?? '').replace(/\D/g, '').includes(qDigits)))
    : all;
  const totals = { count: matched.length, salesUsd: 0, paidUsd: 0, debtUsd: 0 };
  for (const r of matched) {
    const s = isReturnType(r.type) ? -1 : 1;
    totals.salesUsd += s * r.totalUsd;
    totals.paidUsd += s * r.paidUsd;
    totals.debtUsd += s * r.debtUsd;
  }
  return { rows: withPaid(ctx, matched.slice(0, p.limit)), truncated: matched.length > p.limit, totals };
}
