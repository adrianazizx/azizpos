# Architecture

## Shape

```
 Till (Windows, offline-first)                         Cloud
 ┌───────────────────────────────────┐   HTTPS/gzip   ┌────────────────────────────┐
 │ Renderer (React, Arabic RTL)      │   push/pull    │ Vercel Functions (Node)    │
 │   └─ window.azizpos.invoke ──┐    │  ───────────▶  │  /api/sync/push|pull|…     │
 │ Preload (one IPC bridge)     │    │                │  /api/devices/enrol        │
 │ Main process                 ▼    │                │  owner dashboard (Next.js) │
 │   ipc/handlers (Zod) → services   │                │          │ pooled pg       │
 │   services → repo (outbox) ──────▶│ SQLite (WAL,   │          ▼                 │
 │   SyncEngine (background)         │ sync=FULL)     │ Neon Postgres (Frankfurt)  │
 └───────────────────────────────────┘                └────────────────────────────┘
```

* `packages/core` — pure domain logic: money (BigInt inside, safe integers at the edges), rates,
  pricing, cash rounding, settlement, weighted-average costing, exchange differences, invoice
  totals, and one **posting rule per document type** returning stock movements + journal lines.
* `packages/db` — Drizzle tables for SQLite and Postgres (synced tables identical, parity-tested),
  plus cloud-only tables (change log, device credentials, enrolment codes, rate limits, auth).
* `packages/schema` — Zod: sync messages, and entity payload validators generated from the tables.
* `packages/ui` — the look shared by both apps: Tailwind v4 design tokens, component classes and the
  icon set (DECISIONS T75).
* `packages/sync` — the **shared reducer** (pure decision function used by both sides), the
  device `SyncEngine` (backoff, bootstrap, never blocks the UI), and the **server** implementation
  (push/pull/snapshot/enrol/rate limit) used by the Vercel routes and the simulation tests.
* `apps/desktop` — Electron. `src/main/services/*` hold the business operations; `src/main/repo/`
  is the only writer of synced tables; `src/main/ipc/handlers.ts` is the only API the screens see.
* `apps/cloud` — Next.js App Router: thin route handlers over `@azizpos/sync/server`, and the owner
  dashboard (mobile first, owner and manager logins, camera scanning and price check; DECISIONS T76–T77, T79)
  reading Postgres directly: read-only for shop data, writes only device credentials and dashboard logins. One
  public page, `/p/<slug>`, shows a customer the retail price of one item in SYP (T79).

## Writing data on the till

1. A screen calls `invoke('sales.post', …)`. The handler validates with Zod and calls the service.
2. The service checks permissions (`ctx.require`, one-time manager approval tokens), prices the cart
   from the catalog and current rate, settles the payment, and asks `packages/core` for the stock
   movements and journal lines.
3. `persistPosted` writes header, lines, payments, movements, journal entry and lines in **one SQLite
   transaction**; every row goes through `Repo`, which appends an outbox record in the same
   transaction. Clock guard, lock date and gapless numbering happen inside it too.
4. Insert-only tables are protected by triggers; the architecture test forbids writes elsewhere.

## Durability

`journal_mode=WAL`, `synchronous=FULL`, foreign keys on. Each document is one transaction.
The power-cut test hard-kills a posting process 100 times and checks that nothing is half-posted,
numbering is gapless and every row has its outbox record. A hard kill proves **atomicity**;
surviving a real power loss also needs the disk to honour flushes — cheap hard disks may cache
writes, so a small UPS for the till is recommended. Backups: automatic at shift close and daily,
manual on demand; gzip + SHA-256 manifest; restore verifies checksum and integrity first. The
start-up integrity check runs in a worker thread; a damaged database opens the recovery screen.

## Security

Electron: context isolation, no Node in the renderer, sandbox, strict CSP, no navigation or new
windows, permission requests denied, single IPC channel with sender check. Device token in Electron
`safeStorage` (DPAPI on Windows). Cloud: device tokens and enrolment codes stored as SHA-256 hashes;
Better Auth sessions in Postgres; rate limits on login, enrolment and sync; the Neon string exists
only on Vercel. PINs are counter protection only (anyone with the database file could brute-force a
4-digit PIN); the encrypted local database is planned for M9.

## Performance (measured, Mac SSD; verify on the shop PC)

50k items, 5k parties, 500k invoice lines (≈700 MB database): barcode lookup p95 1.2 ms, add line
p95 5 ms, post invoice p95 15 ms, database ready at start-up in milliseconds (integrity check
afterwards in the background: 7.7 s on SSD). Name search p95 ≈ 78 ms.
