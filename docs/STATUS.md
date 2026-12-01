# Status

_A new session resumes from this file. Keep it current._

**Mode:** one-shot build (DECISIONS D13). Last updated 2026-12-01.

## Built and verified on the developer Mac
- Money and currency core: E1–E8 (with owner adjustments), 100% coverage of `money/**`, property
  tests (balanced journals, bounded rounding, exact USD↔SYP round trip). 135 package tests.
- Posting rules for every document type, hand-calculated stock/voucher examples.
- Desktop services: setup, users/roles/PIN/approvals, audit, settings, rates, clock guard, gapless
  numbering, catalog + Arabic FTS search, parties + statements, sales (two currencies, credit in
  USD, discounts, overrides, park/resume, returns), shifts with variance, purchases, stock
  (adjust, opening, transfer, stocktake), vouchers, revaluation, year-end, lock date, 24 reports,
  Excel/PDF export, export-everything, import wizard (xlsx/csv, Windows-1256), printing (HTML +
  ESC/POS raster, drawer pulse, labels), backup/restore, sync store + HTTPS transport + enrolment.
- Tests: full shop day; scripted month (trial balance balances, statements per currency, E3/E4/E5
  on real documents); backup round trip; power-cut (100 hard kills); sync simulation (3 tills, real
  Postgres, faults, convergence, replay-safe); HTTP end to end against `next start`; architecture
  test; performance gates on 50k items / 5k parties / 500k lines; Playwright e2e through the Arabic UI.
- Cloud: sync API, enrolment, Better Auth dashboard (Arabic/English, phone layout); builds; migrations.
- Packaging: electron-builder config validated with a macOS `--dir` build that launches.
- CI and release workflows written.

## Not yet verified (needs the owner or a real environment)
- The Windows installer is built by CI (artifact "AzizPOS-installer") but has not been installed on
  a real Windows 10 PC yet.
- Vercel + Neon deployment, the Neon–Vercel integration variable names, Neon PITR window.
- Real receipt printer, cash drawer and barcode scanner.
- Performance on the shop's hard-disk PC (numbers above are from an SSD).

## Where the project lives (2026-12-01)
- Working copy: **`~/Developer/AzizPOS`** (outside iCloud). Never keep this repo, `node_modules`
  or test databases in an iCloud-synced folder: iCloud offloaded files and stalled on ~41k
  `node_modules` files, which made builds and git hang.
- The first 11 commits live in the old copy `~/Desktop/AzizPOS/.git`. This repo starts with a single
  import commit whose files were verified byte-for-byte against that repo's index. To bring the old
  history in once iCloud has downloaded it: `git fetch ~/Desktop/AzizPOS main:refs/heads/desktop-history`.
- The old copy also holds a worktree from another session
  (`.claude/worktrees/appliances-dollar-store-fit-6306a9`, branch
  `pomidor/appliances-dollar-store-fit-6306a9` at `ae9cbe7`, no extra commits); it was not copied.

## GitHub and CI (2026-12-01)
- Repository: https://github.com/adrianazizx/azizpos (public), branch `main`.
- CI is green on Linux (lint, typecheck, all tests incl. sync simulation on Postgres, migrations,
  builds, Playwright e2e under xvfb) and on Windows (desktop tests incl. power-cut, NSIS installer).
- The first Windows run found that backups failed on Windows (fsync on a read-only handle); fixed.

## Done since the last status
- Bulk SYP repricing (by percent, or to restore a USD margin over cost) with preview, applied with
  `price.edit` and audited; managers can resolve sync conflicts. Screens: rate screen, Settings → Sync.
- Full verification in the new location: 135 package tests (money core 100% coverage), 31 desktop
  tests incl. power-cut and the sync simulation on Postgres, HTTP end to end against `next start`,
  Playwright e2e, cloud and desktop builds.

## Blocked on the owner
- Move the project out of iCloud Drive (e.g. `~/Developer/AzizPOS`) or mark it "Keep Downloaded".
- GitHub repo, Neon project (Frankfurt), Vercel project and their secrets (docs/DEPLOYMENT.md).
- Confirm: supplier balances stay in the purchase document's currency (D10 assumption).
- Code signing decision (docs/DEPLOYMENT.md §5).

## Known limitations
- Batch/expiry and serial-number columns exist and can be enabled per item, but there is no screen
  yet for entering batches/serials on documents.
- Two-rate (buy/sell) mode deferred (D12).
- The shift X/Z "Print" button prints the screen via the browser print dialog, not a receipt template.
- Default Electron icon (no AzizPOS icon yet).
