/**
 * Customers and suppliers (spec §4). Balances are kept per currency and derived from the
 * journal (receivable/payable lines with the party). Customer debts are USD (D10).
 */
import { z } from 'zod';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { accounts, documents, journalLines, parties } from '@azizpos/db/sqlite';
import { normalizeArabic, phoneKey } from '@azizpos/core';
import type { AppContext } from './context';
import { AppError } from './errors';

export const partyInput = z.object({
  id: z.string().nullable().optional(),
  /** Empty or missing: the next code for this device is generated (see nextPartyCode). */
  code: z.string().trim().max(40).nullable().optional(),
  nameAr: z.string().trim().min(1).max(200),
  nameEn: z.string().trim().max(200).nullable().optional(),
  kind: z.enum(['customer', 'supplier', 'both']),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(400).nullable().optional(),
  creditLimitUsd: z.number().int().nonnegative().nullable().optional(),
  defaultPriceLevelId: z.string().nullable().optional(),
  defaultCurrency: z.enum(['USD', 'SYP']).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  active: z.boolean().default(true),
});

/**
 * The next free party code for this device: "T1-0001", "T1-0002"… The device code in front keeps
 * two tills that add customers offline from producing the same code.
 */
export function nextPartyCode(ctx: AppContext): string {
  const prefix = `${ctx.identity().deviceCode}-`;
  const max = ctx.db
    .select({ code: parties.code })
    .from(parties)
    .all()
    .filter((r) => r.code.startsWith(prefix) && /^\d+$/.test(r.code.slice(prefix.length)))
    .reduce((m, r) => Math.max(m, Number(r.code.slice(prefix.length))), 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

export function savePartyRow(ctx: AppContext, raw: unknown): string {
  const input = partyInput.parse(raw);
  const code = input.code || nextPartyCode(ctx);
  const clash = ctx.db
    .select({ id: parties.id })
    .from(parties)
    .where(and(eq(parties.code, code), isNull(parties.deletedAt)))
    .all()
    .find((r) => r.id !== input.id);
  if (clash) throw new AppError('errors.party_code_taken', { code });
  const values = {
    code,
    nameAr: input.nameAr,
    nameEn: input.nameEn ?? null,
    kind: input.kind,
    phone: input.phone ?? null,
    address: input.address ?? null,
    creditLimitUsd: input.creditLimitUsd ?? null,
    defaultPriceLevelId: input.defaultPriceLevelId ?? null,
    defaultCurrency: input.defaultCurrency ?? null,
    notes: input.notes ?? null,
    active: input.active,
  };
  if (input.id) {
    ctx.repo.update('parties', input.id, values);
    return input.id;
  }
  return ctx.repo.insert('parties', values).id;
}

const isCustomerKind = (kind: string) => kind === 'customer' || kind === 'both';

/**
 * Customers (and parties that are both) whose phone is the same number, in any format (phoneKey).
 * Inactive customers count: their number is still taken. Numbers too short to compare match nobody.
 */
export function findCustomersByPhone(ctx: AppContext, phone: string | null | undefined, exceptId?: string | null) {
  const key = phoneKey(phone);
  if (!key) return [];
  const rows = ctx.db
    .select()
    .from(parties)
    .where(and(isNull(parties.deletedAt), inArray(parties.kind, ['customer', 'both'])))
    .orderBy(asc(parties.nameAr))
    .all()
    .filter((p) => p.id !== exceptId && phoneKey(p.phone) === key)
    .sort((a, b) => Number(b.active) - Number(a.active));
  const balances = balancesFor(ctx, rows.map((r) => r.id));
  return rows.map((p) => ({ ...p, balances: balances.get(p.id) ?? [] }));
}

/**
 * One customer per phone number (DECISIONS T64): refuses a customer whose number already belongs to
 * another customer. Suppliers are not checked. Keeping a record's own number unchanged is always
 * allowed, so duplicates that came from an import or from two offline tills do not block other edits.
 * The spreadsheet importer does not call this.
 */
export function assertPhoneFree(ctx: AppContext, input: { id?: string | null; kind: string; phone?: string | null }): void {
  if (!isCustomerKind(input.kind)) return;
  const key = phoneKey(input.phone);
  if (!key) return;
  if (input.id) {
    const before = ctx.db.select({ phone: parties.phone, kind: parties.kind }).from(parties).where(eq(parties.id, input.id)).get();
    if (before && isCustomerKind(before.kind) && phoneKey(before.phone) === key) return;
  }
  const other = findCustomersByPhone(ctx, input.phone, input.id)[0];
  if (other) throw new AppError('errors.party_phone_taken', { name: other.nameAr, code: other.code });
}

export function saveParty(ctx: AppContext, raw: unknown): string {
  ctx.require('party.edit');
  const input = partyInput.parse(raw);
  return ctx.repo.tx(() => {
    assertPhoneFree(ctx, input);
    const id = savePartyRow(ctx, input);
    ctx.audit('party.save', { entity: 'parties', entityId: id });
    return id;
  });
}

export const quickCustomerInput = z.object({
  nameAr: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(40).nullable().optional(),
  creditLimitUsd: z.number().int().nonnegative().nullable().optional(),
});

/**
 * A new customer added at the till: name and phone, code generated. Needs `party.create` (cashiers
 * have it) or `party.edit`; only `party.edit` may set a credit limit. Returns the new row, ready to
 * attach to the invoice.
 */
export function quickAddCustomer(ctx: AppContext, raw: unknown) {
  const input = quickCustomerInput.parse(raw);
  const full = ctx.can('party.edit');
  if (!full) ctx.require('party.create');
  const id = ctx.repo.tx(() => {
    assertPhoneFree(ctx, { kind: 'customer', phone: input.phone });
    const id = savePartyRow(ctx, { nameAr: input.nameAr, kind: 'customer', phone: input.phone || null, creditLimitUsd: full ? (input.creditLimitUsd ?? null) : null });
    ctx.audit('party.create', { entity: 'parties', entityId: id });
    return id;
  });
  return getParty(ctx, id);
}

export interface PartyBalance {
  readonly currency: 'USD' | 'SYP';
  readonly ledger: 'receivable' | 'payable';
  /** Signed, debit positive: positive receivable = they owe us; negative payable = we owe them. */
  readonly amount: number;
  readonly usd: number;
}

/** Balances per ledger and currency for many parties at once. */
export function balancesFor(ctx: AppContext, partyIds: readonly string[]): Map<string, PartyBalance[]> {
  const out = new Map<string, PartyBalance[]>();
  if (partyIds.length === 0) return out;
  const rows = ctx.db
    .select({
      partyId: journalLines.partyId,
      role: accounts.role,
      currency: journalLines.currency,
      amount: sql<number>`sum(${journalLines.amount})`,
      usd: sql<number>`sum(${journalLines.usd})`,
    })
    .from(journalLines)
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(inArray(journalLines.partyId, [...partyIds]), inArray(accounts.role, ['receivable', 'payable'])))
    .groupBy(journalLines.partyId, accounts.role, journalLines.currency)
    .all();
  for (const r of rows) {
    if (!r.partyId) continue;
    const list = out.get(r.partyId) ?? [];
    list.push({ currency: r.currency, ledger: r.role as 'receivable' | 'payable', amount: r.amount, usd: r.usd });
    out.set(r.partyId, list);
  }
  return out;
}

export function listParties(ctx: AppContext, input: { query?: string; kind?: 'customer' | 'supplier' | null; limit?: number; includeInactive?: boolean } = {}) {
  const q = normalizeArabic(input.query ?? '');
  // Phone numbers are typed with or without spaces and dashes: compare digits only.
  const qDigits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  const rows = ctx.db
    .select()
    .from(parties)
    .where(
      and(
        isNull(parties.deletedAt),
        input.includeInactive ? undefined : eq(parties.active, true),
        input.kind === 'customer' ? inArray(parties.kind, ['customer', 'both']) : input.kind === 'supplier' ? inArray(parties.kind, ['supplier', 'both']) : undefined,
      ),
    )
    .orderBy(asc(parties.nameAr))
    .all()
    .filter((p) => !q || normalizeArabic(`${p.code} ${p.nameAr} ${p.nameEn ?? ''} ${p.phone ?? ''}`).includes(q) || (qDigits.length >= 3 && normalizeArabic(p.phone ?? '').replace(/\D/g, '').includes(qDigits)))
    .slice(0, Math.min(input.limit ?? 100, 1000));
  const balances = balancesFor(ctx, rows.map((r) => r.id));
  return rows.map((p) => ({ ...p, balances: balances.get(p.id) ?? [] }));
}

export function getParty(ctx: AppContext, id: string) {
  const p = ctx.db.select().from(parties).where(eq(parties.id, id)).get();
  if (!p) throw new AppError('errors.not_found');
  return { ...p, balances: balancesFor(ctx, [id]).get(id) ?? [] };
}

/** USD receivable balance (customer debt) — for credit-limit checks. */
export function customerDebtUsd(ctx: AppContext, partyId: string): number {
  return (balancesFor(ctx, [partyId]).get(partyId) ?? []).filter((b) => b.ledger === 'receivable').reduce((a, b) => a + b.usd, 0);
}

export interface StatementLine {
  date: number;
  documentId: string | null;
  number: string | null;
  type: string | null;
  memo: string | null;
  debit: number;
  credit: number;
  balance: number;
  usd: number;
}

/** Party statement for one ledger and currency, with a running balance. */
export function partyStatement(ctx: AppContext, input: { partyId: string; currency: 'USD' | 'SYP'; ledger?: 'receivable' | 'payable' | null; from?: number | null; to?: number | null }) {
  const rows = ctx.sqlite
    .prepare(
      `SELECT jl.entry_date AS date, je.document_id AS documentId, d.number AS number, d.type AS type, COALESCE(jl.memo, je.memo) AS memo,
              jl.amount AS amount, jl.usd AS usd
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.entry_id
         JOIN accounts a ON a.id = jl.account_id
         LEFT JOIN documents d ON d.id = je.document_id
        WHERE jl.party_id = ? AND jl.currency = ? AND a.role IN (${input.ledger ? '?' : "'receivable','payable'"})
        ORDER BY jl.entry_date, jl.rowid`,
    )
    .all(...[input.partyId, input.currency, ...(input.ledger ? [input.ledger] : [])]) as { date: number; documentId: string | null; number: string | null; type: string | null; memo: string | null; amount: number; usd: number }[];
  let balance = 0;
  let opening = 0;
  const lines: StatementLine[] = [];
  for (const r of rows) {
    balance += r.amount;
    if (input.from && r.date < input.from) {
      opening = balance;
      continue;
    }
    if (input.to && r.date > input.to) continue;
    lines.push({ date: r.date, documentId: r.documentId, number: r.number, type: r.type, memo: r.memo, debit: r.amount > 0 ? r.amount : 0, credit: r.amount < 0 ? -r.amount : 0, balance, usd: r.usd });
  }
  return { opening, lines, closing: balance };
}

/** Open sales invoices on credit for a customer (for returns and receipts). */
export function openCreditInvoices(ctx: AppContext, partyId: string) {
  return ctx.db
    .select()
    .from(documents)
    .where(and(eq(documents.partyId, partyId), eq(documents.type, 'sales_invoice'), sql`${documents.debtAmount} <> 0`))
    .all();
}
