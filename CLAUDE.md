# AzizPOS — working rules

Offline-first POS and accounting for a retail shop in Syria (USD + SYP). The specification is
POS_BUILD_PROMPT.md (owner's brief); decisions are in docs/DECISIONS.md; status in docs/STATUS.md.

## Commands
- `pnpm install` — installs everything; the desktop postinstall rebuilds better-sqlite3 for Electron.
- `pnpm check` — secret scan, lint, typecheck, all tests (what CI runs, minus Postgres/e2e).
- `pnpm test` — pure packages (Node). `pnpm --filter @azizpos/desktop test` — desktop tests inside
  Electron's Node (`scripts/electron-vitest.mjs`), so native modules match the shipped ABI.
- Sync simulation needs `TEST_DATABASE_URL=postgres://…`; HTTP e2e needs `CLOUD_URL` + `CLOUD_DATABASE_URL`;
  performance gates need `PERF=1`.
- `pnpm --filter @azizpos/desktop dev | build | e2e | package:win`; `pnpm --filter @azizpos/cloud dev | build`.
- Migrations: desktop `pnpm --filter @azizpos/desktop db:generate` (+ custom SQL via
  `scripts/write-guards-migration.mjs`); cloud `pnpm --filter @azizpos/cloud db:generate` then `db:migrate`.

## Architecture rules that must never be broken
1. **Money is integers.** Minor units (cents / old pounds), unit amounts e4, quantities e3, rates e4.
   All arithmetic goes through `packages/core/src/money` (`divRound`). ESLint bans `parseFloat`,
   `Math.round` and `toFixed` in source.
2. **Only `apps/desktop/src/main/repo/` writes synced tables** (architecture test). Every write appends
   an outbox row in the same transaction. SQL keywords are written in UPPERCASE (the test relies on it).
3. **Posted history is insert-only** (documents, lines, payments, stock movements, journals, rates,
   audit, cash counts). Code refuses; SQLite triggers refuse; both sync reducers refuse.
   Corrections are new documents. Drafts live in the local `drafts` table and never sync.
4. **One posting rule per document type, in `packages/core/src/posting`** (pure). Desktop services
   persist the result in ONE transaction via `services/posting.ts` (`persistPosted`).
5. **Every posted document stamps currency, rate and USD equivalents.** Never recompute old documents.
6. **Device clocks are untrusted.** Ordering between devices = server sequence. Clock guard before posting.
7. **No network call on a user action path.** Sync runs in the background (`SyncEngine`).
8. **The Neon connection string never ships in the desktop app.** Tills only talk HTTPS to the API.
9. **Arabic RTL first.** Use logical Tailwind classes (`ms-`, `pe-`, `start-`, `text-start`).
10. The renderer never imports main-process or native modules; it reaches data only through
    `window.azizpos.invoke(method, args)`; each method validates input with Zod (`src/main/ipc/handlers.ts`).
11. Relative imports are extensionless (Turbopack/Next cannot map `.js` to `.ts`).
12. SQLite and Postgres definitions of synced tables must match (parity test in packages/db).

## Environment
- Keep the repository outside iCloud-synced folders (`~/Developer/AzizPOS`). iCloud offloads files
  and chokes on `node_modules`, which makes tools and git hang.
- Desktop tests leave temporary folders under `$TMPDIR/azizpos-*`; the performance test writes ~1 GB.

## Conventions
- Errors shown to users are `AppError(code, params)`; codes are i18n keys in `src/renderer/src/i18n/{ar,en}.ts`
  (both files must have identical keys — `en.ts` is typed against `ar.ts`).
- Sensitive actions call `ctx.audit(...)`; manager approvals are one-time tokens held in the main process.
- Keep docs/STATUS.md and docs/DECISIONS.md current at the end of every work session.
