/**
 * One posted document read back for display (the "open an invoice from a statement" view):
 * header, item lines or account lines, payments, and the documents linked to it.
 * Read-only: posted history is never changed here.
 */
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
import { cashRound, convert } from '@azizpos/core';
import type { DocumentDetail, DocumentRef } from '../../shared/documents';
import type { AppContext } from './context';
import { AppError } from './errors';
import { getShopSettings } from './settings';
import { splitSerials } from './tracking';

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

  const other: 'USD' | 'SYP' = doc.currency === 'USD' ? 'SYP' : 'USD';
  const otherExact = convert({ currency: doc.currency, minor: doc.total }, other, doc.rateE4);
  const otherTotal =
    other === 'SYP'
      ? cashRound(otherExact, getShopSettings(ctx)['currency.cashRounding'], 'in')
      : otherExact;

  return {
    id: doc.id,
    type: doc.type,
    number: doc.number,
    date: doc.docDate,
    currency: doc.currency,
    rateE4: doc.rateE4,
    userName: user?.displayName ?? '',
    party: party
      ? { id: party.id, code: party.code, nameAr: party.nameAr, nameEn: party.nameEn }
      : null,
    itemLines: lines
      .filter((l) => l.itemId)
      .map((l) => {
        const it = itemRows.find((i) => i.id === l.itemId);
        return {
          id: l.id,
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
        };
      }),
    accountLines: lines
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
      }),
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
    original: original ? ref(original) : null,
    returns: returnDocs.map(ref),
  };
}
