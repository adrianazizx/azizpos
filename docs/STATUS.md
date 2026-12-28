# Status

_A new session resumes from this file. Keep it current._

**Mode:** one-shot build (DECISIONS D13). Last updated 2026-12-28.

## Built and verified on the developer Mac
- Money and currency core: E1–E8 (with owner adjustments), 100% coverage of `money/**`, property
  tests (balanced journals, bounded rounding, exact USD↔SYP round trip). 135 package tests.
- Posting rules for every document type, hand-calculated stock/voucher examples.
- Desktop services: setup, users/roles/PIN/approvals, audit, settings, rates, clock guard, gapless
  numbering, catalog + Arabic FTS search, parties + statements, sales (two currencies, credit in
  USD, discounts, overrides, park/resume, returns; a return on a credit invoice gives back at most
  the cash paid on it), shifts with variance, purchases, stock (adjust, opening, transfer,
  stocktake), batches/expiry and serial numbers on document lines, read-only document viewer (from
  statements, reports and recent invoices), vouchers, revaluation, year-end, lock date, 28 reports,
  Excel/PDF export, export-everything, import wizard (xlsx/csv, Windows-1256), printing (HTML +
  ESC/POS raster, drawer pulse, X/Z reports on the receipt printer), barcode labels (generated
  in-store EAN-13, template designer, label printer via Windows driver / TSPL / ZPL),
  backup/restore, sync store + HTTPS transport + enrolment.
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
- Real label printer (Windows driver, TSPL, ZPL): use Settings → Printing → Label printer → Test label on the shop PC.
  If a TSPL label prints black and white swapped, the bit inversion in `printing/labelcmd.ts` is the one line to change.
- Performance on the shop's hard-disk PC (numbers above are from an SSD).

## Where the project lives (2026-12-01)
- Working copy: **`~/Developer/AzizPOS`** (outside iCloud). Never keep this repo, `node_modules`
  or test databases in an iCloud-synced folder: iCloud offloaded files and stalled on ~41k
  `node_modules` files, which made builds and git hang.
- The first 11 commits live in the old copy `~/Desktop/AzizPOS/.git`. This repo starts with a single
  import commit whose files were verified byte-for-byte against that repo's index. To bring the old
  history in once iCloud has downloaded it: `git fetch ~/Desktop/AzizPOS main:refs/heads/desktop-history`.
- The old copy also holds about ten worktrees under `.claude/worktrees/`, from sessions that were
  started there by mistake; all sit at its last commit `aad9281` with no work of their own (checked
  2026-12-15). A session that starts in `~/Desktop/AzizPOS` should move to `~/Developer/AzizPOS`.
- Sessions here work in git worktrees under `~/Developer/AzizPOS/.claude/worktrees/`. That folder
  is excluded in this clone's `.git/info/exclude` (not in `.gitignore`), so the main checkout's
  `git status` stays clean.

## GitHub and CI (updated 2026-12-15)
- Repository: https://github.com/adrianazizx/azizpos (public), branch `main`.
- CI is green on Linux (lint, typecheck, all tests incl. sync simulation on Postgres, migrations,
  builds, Playwright e2e under xvfb) and on Windows (desktop tests incl. power-cut, NSIS installer).
- The first Windows run found that backups failed on Windows (fsync on a read-only handle); fixed.
- Work lands through pull requests merged with a merge commit: #1 interface redesign, #2 returns
  against credit invoices, #3 barcode labels, #4 batches/serials/Z reports/icon, #5 item cost history,
  #6 UX round 1, #7 UI round 2. Each PR runs
  "Lint, typecheck, tests (Linux + Postgres)" and "Windows installer"; a Vercel project (`sync`,
  root `apps/cloud`) builds a preview of the cloud app for each PR.
- `main` has no required checks and the repository does not allow auto-merge, so wait for both CI
  jobs to pass before merging by hand. Parallel branches touch the same files (`sales.ts`, i18n,
  these docs); merge `main` into a branch before merging it, and take the next free DECISIONS number
  at that point (two branches both picked T44 once).

## Done since the last status
- **Release 0.2.0 (2026-12-28)**: the Profit collected report, the Expenses fix and Cairo on the screens. The version is in
  `apps/desktop/package.json`; pushing the tag `v0.2.0` runs the Release workflow. Create the draft release for the tag
  before pushing it: electron-builder reuses a draft that is there, and otherwise makes two and splits the files (0.1.0).
- **Profit collected (2026-12-28)**, DECISIONS T92, branch `profit-collected`: a report of the cash customers paid and the
  profit it earned per day, the cost of each invoice first, then operating expenses and net profit. The Expenses report no
  longer drops to zero for a closed year. `test/profit-collected.test.ts` checks it on real postings, and against a separate
  payment-by-payment model over 120 random sales and receipts. Under 1 s for 500,000 lines with 30,000 credit invoices.
  The Today screen and the owner's phone still show profit on all sales, paid or not.
- **Cairo on the screens (2026-12-22)**, DECISIONS T91, branch `cairo-font`: till and dashboard; paper and the label
  preview stay in Noto. Tests: `e2e/app.spec.ts` (Cairo is loaded from the app's own files) and `e2e/labels.spec.ts`
  (a label is drawn in the font it prints in). Verified on the developer Mac: 176 package tests, 150 desktop tests
  with Postgres, 18 till and 2 dashboard browser tests. Not tried on Windows, where text is drawn differently.
- **Release 0.1.0 (2026-12-22)**: the first GitHub Release, from `59e0cf8` (PR #28). electron-builder made two drafts
  and put the `.blockmap` in the other one, so the release has none: the next update downloads in full.
- **The mistakes of an ordinary day (2026-12-22)**, DECISIONS T81–T90, branch `daily-use-fixes`. A hands-on review of
  the till and the cloud (every role, a cut connection, a second till) ranked eleven ways an ordinary slip recorded
  wrong money or lost work; the automated tests all passed and covered none of them. All eleven are fixed, with the
  improvements the review listed per role: scans always reach the invoice (never a money box), "on account" pays
  nothing by default, 1.5 stays 1.5, a parked invoice no longer costs the open one, costs cannot be forgotten, a
  shift closes only after count and comparison, vouchers can be undone, a stocktake is kept and counted by scanner,
  a disconnected till can reconnect, the cloud dates its numbers, and the owner's phone shows invoices, cash and
  shift differences. No migration and no new permission.
  Tests: `scan-burst.test.ts` (scanner or person), `daily-use.test.ts` (undoing each kind of voucher brings the books
  back exactly across rate changes; stocktake through a power cut with a sale in between; blind count; invoice search;
  approvers; checklist), `cloud-rejoin.test.ts` (Postgres: disconnect, sell, reconnect, upload once),
  `cloud-dashboard.test.ts` (day, invoice, cash and shifts equal the till's; stale prices), `freshness.test.ts`, core
  tests for `postReversal` and WhatsApp numbers, new `e2e/daily-use.spec.ts` (each mistake through the UI, scanner
  imitated at 3 ms per key) and the dashboard's browser test (day → invoice → cash; no page wider than a phone).
  Also found and fixed on the way: a window opened right after another closed could lose its cursor to the search box.
  Verified on the developer Mac 2026-12-22: `pnpm check` green (176 package tests, 150 desktop tests with Postgres),
  `http-sync` against a running cloud build, 18 till and 2 dashboard browser tests, the speed gate on 500,000 lines, and
  the changed flows by hand in the built till and on a phone-sized dashboard.
  Not verified: a real scanner's key timing (see PILOT_CHECKLIST), a real drawer, WhatsApp on the shop PC, the pages on
  the production domain (after merge).
  Left out on purpose: receipts, expenses and invoices still each start at 000001 (the spec's numbering per type; the
  type is always printed beside the number), and the rate is still set on a till only, not from the phone.
- **Below cost at the listed price is flagged too (2026-12-22)**, DECISIONS T80, branch `below-cost-warning`. The owner
  sold «خلاط كهربائي» (A002) at its listed $75 (11,625 SYP at 155) with no warning. Cause: the Sale screen checked
  only lines with a price or discount set by hand (T62); the amber price on the other line meant "typed by hand", not
  "below cost". On a copy of the owner's Mac till database A002 had last cost $100.00 (5 bought at $100) and average
  $55.27, so $75 is $25 under the last cost, which T62 counts as below. Now every priced line is checked
  (`priceCheckLines`, `src/shared/costs.ts`); the line keeps T62's red mark and an amber note under the cart names
  the item (with `cost.view`: by how much). Warn only. Tests: `costs.test.ts` (the owner's cart built the same way:
  SYP at 155, typed fan above cost not flagged, listed blender flagged `last`; which lines are asked), new
  `e2e/below-cost.spec.ts` (owner sees the mark and "$25.00 below the last cost", removing the line clears it,
  cashier sees the mark and note without numbers; screenshots in `test-results/below-cost/`), perf gate for checking
  a whole cart. Not verified: on the owner's till itself (needs the new build installed).
- **Item search: Enter right after typing acts on the typed text (2026-12-22)**, branch `item-search-stale-enter`, no
  new decision. The till's item search (Sale screen, purchase and other invoice lines, reports, label designer) searches
  120 ms after typing stops; Enter in that gap took the highlighted row of the list still on screen from the text
  before (the list for «زيت» showing, «شاي» typed and Enter: the oil went on the invoice), or found nothing, and the
  "Enter again adds it as a new item" check (T69) could read that older list too. `ItemSearch` now remembers which
  text the shown list answers; with an older list, Enter searches the typed text in the scan queue, after the exact
  barcode, and acts on that (same fix as `PartyPicker` in PR #25). Scans were not affected (the exact barcode is
  looked up first) and keep their order. New `e2e/item-search.spec.ts` (failed 3/3 before the fix, passes 5/5 with
  `--repeat-each 5`).
- **Price check by QR code (2026-12-22)**, DECISIONS T79, branch `qr-price-check`. The till's item form prints a
  price-check QR sticker (new label field `qr`, built-in template «رمز السعر QR 40×30», encoder `uqr`); a
  customer's phone camera opens `azizpos.vercel.app/p/<slug>`, which shows the retail price of the base unit in
  SYP only, as the till charges it today, with no login. The dashboard's Scan tab is now Price check (one box for
  name, code, barcode or label link) and the item page shows every price in SYP and USD. Tests: `pricecheck.test.ts`
  (link round trip), `labels.test.ts` (shared and service: QR sizing, sticker, templates, link per till address),
  `scanner.test.ts` (the phone's ZXing decoder reads the till's QR back to the item), `cloud-dashboard.test.ts`
  (the customer price and both-currency prices equal the till's `priceCart` for USD and SYP prices; missing,
  inactive and unpriced items), `cloud-enrol.test.ts` (retail level id), Playwright in Chrome (customer page without
  login shows SYP only; typed name, label link and code on Price check) and in Electron (`e2e/labels.spec.ts`: the
  item form's button, the QR preview, the not-enrolled warning). Found on CI and fixed: the dashboard browser test
  failed from 21:00 UTC (Damascus is already on the next day, so the till's 09:00 UTC sales were not "today"); the
  test sales are now never in the future, and after 21:00 UTC the test finds them on the Sales page. Also found on
  CI and fixed (a real till bug): in the customer picker, Enter pressed right after typing a name, before its search
  answered, picked the top row of the list still on screen (e.g. «أبو محمد») instead of acting on the typed name; it
  now searches the typed name first (`PartyPicker`, `components/pickers.tsx`; `e2e/app.spec.ts` presses Enter at
  once with the old list showing). Not verified: a printed sticker scanned by a real
  phone camera from a real label printer; the page on the production domain (after merge).
- **Owner dashboard redesign: POS look, owner and manager logins, scan stock on the phone (2026-12-17)**, DECISIONS
  T76–T77, branch `dashboard-redesign` (on top of `ui-package`, T75). Mobile first (bottom tabs on the phone, the
  till's dark sidebar on wide screens), built from the shared `@azizpos/ui` look. New pages: Today (the till's Home),
  Scan (camera, self-hosted ZXing decoder), Stock, Item, Debts, party statements, Sales, Users, More; Rate, Devices
  and Conflicts restyled. Managers are added on the Users page with any of four areas (stock, sales, costs, debts);
  cloud migration 0004. Debt ageing moved to `@azizpos/core` and the till's report uses it. Tests: new
  `apps/desktop/test/cloud-dashboard.test.ts` (a real till syncs to Postgres; every dashboard number equals the till's
  Home, cost summary, ageing reports and statements; the SQL Arabic folding equals `normalizeArabic`; manager login
  rules), `apps/cloud/test/perms.test.ts`, `apps/cloud/test/scanner.test.ts` (the decoder reads an EAN-13 drawn with
  the till's encoder), and a Playwright run in Chrome (`apps/cloud/e2e`, phone size in Arabic and wide in English:
  owner adds a stock-only manager, who scans a carton by typing its code and sees stock and prices but no costs;
  pages outside their areas send them back). Found and fixed on the way: the SQL folding first stripped Arabic-Indic
  digits (they sit inside the range of marks removed); it now converts digits first, like the till. Not verified:
  the camera on a real phone (needs the owner's iPhone/Android after the deploy).
- **One design system for the till and the dashboard (2026-12-17)**, DECISIONS T75, branch `ui-package`. New package
  `@azizpos/ui` (`tokens.css`, `icons.tsx`) used by the desktop and the cloud dashboard; the desktop's look is
  unchanged (its built CSS has the same size and rules). First step of the dashboard redesign (POS look, owner and
  manager logins, scanning stock on the phone), which follows in its own PR.
- **Cloud go-live, part 1: enrolment and deployment hardening (2026-12-17)**, DECISIONS T71–T73, branch
  `cloud-go-live`. Found on 2026-12-17: the Vercel project `sync` had **no database** (build log "No database URL:
  skipping migrations", `/api/health` 503), and the address recorded as the till's server, the team URL
  `sync-adrian-azizs-projects.vercel.app`, is behind Vercel's login (302), so a till could never have reached it.
  Fixed in code: enrolment codes use the fixed main-branch id (an empty cloud used to bind them to `'main'`); a
  fresh till cannot join an empty cloud (it would have no users) and the code stays usable; enrolment failures are
  translated (wrong/used code, no shop yet, already enrolled, device code taken, too many attempts, not our server,
  no connection); the join screen and Settings → Sync are prefilled with `https://azizpos.vercel.app`; preview
  builds never migrate; `/api/health` hides database errors; `create-owner` asks for the connection string and
  password with hidden input. Docs: DEPLOYMENT §2–4 rewritten (Neon in the owner's account linked with Neon's own
  integration, Node 24.x, the address), PILOT_CHECKLIST, MANUAL_AR §1/§16. Tests: new `test/cloud-enrol.test.ts` (branch id,
  every enrolment error in both languages, a refused till keeps no token and its identity); `sync-sim.test.ts` now
  starts with a fresh till refused by the empty cloud, which later joins with the same code. Verified on the
  developer Mac: sync simulation on local Postgres green.
  **Done in the owner's accounts the same day (part 2):** domain `azizpos.vercel.app` added to the Vercel project
  (public; the team URL stays behind Vercel's login); Neon project `azizpos` (Frankfurt, Postgres 18) created in the
  owner's Neon account and linked to Vercel `sync` with Neon's own integration (Production → branch `production`,
  Development → `vercel-dev`, previews → throwaway `preview/<branch>` copies, obsolete branches auto-deleted);
  `BETTER_AUTH_URL=https://azizpos.vercel.app` (Production); Node.js 24.x; `BETTER_AUTH_SECRET` (pasted by the
  owner). PR #19 merged; production build applied migrations 0000–0002 on Neon; `/api/health` → `ok`, database
  ~70 ms, `fra1`; a made-up enrolment code is refused with `enrol_code_invalid`. A first owner was created as
  `you@example.com` (the placeholder).
- **Owner dashboard logs in with a username (2026-12-17)**, DECISIONS T74, branch `dashboard-username-login`. The
  login box takes a username (`azizadmin`) or, for older accounts, an e-mail; `create-owner azizadmin` makes the
  login and offers to remove others (after a typed yes). Cloud migration 0003 (`auth_user.username`,
  `display_username`). Verified on the developer Mac against a scratch Postgres and `next start`: migrations
  0000–0003 apply; username sign-in (any case) → session → dashboard; wrong password / unknown user → 401; the
  e-mail login still works; no session → login page; the script refuses short passwords and bad usernames.
  Still to do: the owner runs `create-owner azizadmin` on production after the merge; `http-sync` and the sync
  simulation against Neon's `vercel-dev` branch (the owner saves its strings in `apps/cloud/.env.neon-dev.local`).
- **Reports list redesign (2026-12-16)**, DECISIONS T70, branch `reports-list-redesign`. The report list on the
  Reports screen is now a white panel: the search at the top, recently used reports as chips (never the open one, so it
  no longer shows twice), and groups with an icon tile and a count. The reports sit under a guide line, and the open one
  is tinted with a bar like the main sidebar. The list scrolls inside the panel, so Accounts and Records are reachable,
  and Enter in the search opens the first match. Verified on the developer Mac after merging T69: `pnpm check` green
  (151 package tests, 118 desktop tests + 3 env-gated skips), all 11 Playwright specs green; screenshots checked in
  Arabic and English (chips, scrolled to the bottom, search, no match).
- **New item from the purchase invoice; codes from the category; duplicate barcodes (2026-12-16)**, DECISIONS T69,
  branch `purchase-new-item`. On المشتريات, an item the supplier sent that is not in the catalog is added without leaving
  the invoice: the search ends in «إضافة … كمادة جديدة» (Enter again on an unknown scan opens it too) and a مادة جديدة
  button sits beside it. The full item window opens with the scanned barcode (or typed name) filled in; the saved item goes
  on the invoice. Every new item now **chooses its category first** (a تصنيف جديد button adds one in place) and its
  **code fills in from the category**: categories are numbered 1, 2, 3… (editable in التصنيفات), items `3-0001`,
  `3-0002`…; the code can be typed over; existing items keep theirs. A barcode another item already has (inactive ones
  too) is shown under the units with that item, its code and unit, Save is disabled, and «استخدام هذه المادة» puts that
  item on the invoice (on the Items page «فتح هذه المادة» opens it). Schema: nullable `categories.code` (desktop
  migration 0003, cloud 0002). Tests: new `test/item-codes.test.ts` (5 cases), new Playwright
  `e2e/purchase-new-item.spec.ts` (screenshots in `test-results/purchase-new-item/`); `app`, `no-price` and
  `sharp-edges` specs now choose a category. Verified on the developer Mac: `pnpm check` green (151 package tests incl.
  SQLite/Postgres parity, 118 desktop tests + 3 env-gated skips), all 11 Playwright specs green. Not run locally: the
  Postgres sync simulation and the cloud migration (CI runs both).
- **Open an invoice from an item's cost tabs (2026-12-16)**, DECISIONS T68, branch `invoice-from-history`. In the item
  window, a row of الكلفة والمشتريات (purchase history) opens that purchase invoice over the window: supplier with code and
  phone, the supplier's own invoice number, every line with its price, and (with `cost.view`) two new columns, الكلفة /
  الوحدة and الكلفة بالدولار — the dollar cost after the invoice discount, at the invoice's rate. Free pieces carry a
  مجاني badge; the item's own lines are tinted. The opening-stock row opens with quantities and cost only (no price or
  payment columns). A row of المبيعات والأرباح opens its sales invoice. Escape closes only the invoice; unsaved edits in
  the item window stay. Also: the invoice window no longer draws a divider above a Total that has nothing above it.
  `documents.get` returns `supplierInvoiceNo`, each line's `itemId`, and `cost` (null without `cost.view` or for non-stock-in
  documents). Tests: a new case in `test/documents.test.ts` (SYP purchase with a free line and a 10% discount, opening
  stock, a sale, a cashier), new Playwright `e2e/invoice-from-history.spec.ts` (screenshots in
  `test-results/invoice-from-history/`). Verified on the developer Mac: `pnpm check` green (151 package tests, 113 desktop
  tests + 3 env-gated skips), all 10 Playwright specs green.
- **Customer page and Invoices screen (2026-12-16)**, DECISIONS T66, branch `customer-page`. A customer's name in
  أعمار ديون الزبائن / الموردين, المبيعات حسب الزبون and المستندات, a row of Customers & suppliers, a name on the new
  Invoices screen or in an invoice opens **the customer's page** over the current screen: details (phone, address, notes,
  credit limit), balances, bought, paid (with invoices + receipts), last purchase, and tabs Invoices / Items bought /
  Receipts & payments / Statement. Back (or Esc) returns to the same report or search. **الفواتير / Invoices** (Sell group,
  for `sale.create` or `reports.view`) lists sales invoices and returns with paid, on account and status, searchable by
  number, name or phone, with dates, kind and "on account" filters; a row opens the invoice. New IPC `documents.list`,
  `parties.overview`. Fixed: the party editor cleared price level, currency, notes and address (and reactivated) on save;
  scrambled Arabic ageing headers; scrambled date in the invoice window. Tests: `test/documents.test.ts` (list, filters,
  totals past the cut, permissions), new `test/party-overview.test.ts` (customer, supplier, cashier without costs, report
  party ids), Playwright `e2e/customer-invoices.spec.ts` (screenshots in `test-results/customer-page/`). Verified on the
  developer Mac after merging T62–T65 and T67: `pnpm check` green (151 package tests, 112 desktop tests + 3 env-gated skips), all
  9 Playwright specs green (before T65, labels and tour each failed once with stray keystrokes in the window, then passed).
- **Numbers line up under their headers in every table (2026-12-16)**, DECISIONS T67, branch `table-alignment`. In
  Arabic every number column (`num text-end` cells: reports, cart, catalog, shift, statement, documents, stock, costs…)
  sat on the opposite side of the column from its header, because `.num` made the whole cell left to right. Fixed once in
  `styles.css` (right-to-left pages only; English unchanged), plus `SortTh` putting its arrow before the label in number
  columns. Audited by measuring every reachable table before and after (80 misaligned columns → none); `tour.spec.ts`
  now asserts the cart and the sales report. Verified on the developer Mac: `pnpm check` green (151 package tests,
  105 desktop tests + 3 env-gated skips), all 8 Playwright specs green after merging T65.
- **Till shortcuts right after a dialog closes (2026-12-16)**, DECISIONS T65, branch `dialog-key-race`: a shortcut
  pressed the moment a dialog closed after a save (F3 right after F4 → Enter) could be ignored, which made
  `e2e/app.spec.ts` fail once on CI (and probably the tour's F7 right after the payment window closed, noted under T64).
  The Sale key listener, the payment window's F3 listener and the dialog registry now update inside React's commit.
  New `e2e/dialog-keys.spec.ts` presses the key in that gap: it failed every run before the fix (and with either half
  alone) and has passed ~110 runs since. Verified after merging PRs #10–#12: `pnpm check` green (151 package
  tests, 105 desktop tests + 3 env-gated skips), all 8 Playwright specs green. Stress runs of `app.spec.ts` (~170 with `--repeat-each`, some under
  full CPU load): one failure, at the payment step not the customer one (the payment window closed by itself before
  "تأكيد الدفع" was enabled), during a period when the Mac was slow; not reproduced in 140 later runs with logging of
  every way that window can close. Cause unknown; possibly real keys/clicks reaching the test window on this desktop.
- **Change a line's price on the sale screen, with cost and a below-cost warning (2026-12-16)**, DECISIONS T62,
  branch `sale-price-edit`. F11 (or the tag button / double-click on the price) opens a price window: listed price,
  new price per unit, line total after the line discount; with `cost.view` the last and average cost of that unit with
  profit and margin on each (same colours as the item form); a red warning when the price is below either cost (warn
  only), and a "below cost" mark on the cart line. Cashiers get the warning without any cost and still need a manager
  at payment. Fixed on the way: switching the invoice currency kept a hand-set price's number ($10 → 10 pounds); it is
  now converted at the rate, as are amount discounts. New IPC `sales.checkPrices`; `PricedLine.listedPriceE4`; the
  override audit records `belowCost`. Tests: core `margin.test.ts` (`priceVsCost`, `netUnitPrice`), desktop
  `costs.test.ts` (owner vs cashier, line discount, SYP, carton, audit), Playwright `e2e/price-edit.spec.ts`
  (screenshots in `test-results/price-edit/`); `no-price.spec.ts` now types its price in this window. Verified on the
  developer Mac after merging T63 and T64: `pnpm check` green (151 package tests, 105 desktop tests + 3 env-gated skips),
  `PERF=1` gates pass, all 7 Playwright specs green.
- **Customer by phone in the payment window (2026-12-16)**, DECISIONS T64, branch `invoice-customer-lookup`. The
  payment window (F12) has a **هاتف الزبون / Customer phone** box (F3): a registered number, typed in any format,
  shows that customer and Enter attaches them; a new number asks for a name and adds the customer; **Search by name**
  opens the picker; an attached customer can be changed or removed. One customer per phone number, enforced in the
  main process (`errors.party_phone_taken`) and in F4 / F3 "new customer", which now show the existing customer and
  block saving. Numbers compare by their last 9 digits (`phoneKey` in `packages/core`). The importer is exempt.
  If the customer has their own price level the total changes at once, the untouched amount follows it and a note says
  so. Tests: `packages/core/src/text/phone.test.ts`, three new cases in `test/parties.test.ts`, `app.spec.ts` (attach by
  `+963…`, add a new number, F4 refuses a taken number) and `tour.spec.ts` (`07d2-pay-customer-found`,
  `07d3-pay-customer-repriced`: a wholesale customer C4 with rice at $8.00). Verified on the developer Mac: `pnpm check`
  green (144 package tests, 99 desktop tests + 3 env-gated skips after merging PR #10), all 6 Playwright specs green. Once, the tour's return
  step (F7 right after closing the payment window) did not search; the tour now waits for the window to close, and five
  runs passed.
- **Sale screen: an item with no price (2026-12-16)**, DECISIONS T63, branch `stock-zero-line`: scanning an item with no
  price no longer blanks the names of the lines after it; the line shows "No price" (click to type one), a red note names
  it and Pay stays disabled; posting still refuses it. Verified: `pnpm check` green (141 package tests, 96 desktop tests
  + 3 env-gated skips), Playwright e2e green (6 specs, new `e2e/no-price.spec.ts`).
- **Receive / pay from the customer list (2026-12-15)**, DECISIONS T61, branch `receive-pay` (round C item 1). Each
  customer row has **قبض / Receive** (each supplier **دفع / Pay**), shown in green when there is a balance, and the
  statement has the same buttons. The dialog shows what is owed in USD and SYP, fills the full balance (or its SYP
  equivalent at today's rate), previews what the amounts settle and the balance left, posts on Enter and can print the
  voucher as a receipt. The Vouchers screen uses the same form. Tests: `test/settlement.test.ts` (the preview matches
  the posting, the slip shows the balance left, a cashier needs approval); `tour.spec.ts` receives $5 of $11.80 from a
  customer row and checks the list shows $6.80 (`11b-receive`, `11c-after-receive`). Verified on the developer Mac:
  `pnpm check` green (141 package tests, 95 desktop tests + 3 env-gated skips), all 5 Playwright specs green.
- **UI round 2: till density, Home screen, back-office lists (2026-12-15)**, DECISIONS T55–T60, branch `ui-round2`
  (round D "Today" home and part of round C, catalog filters, from the list below). Till: one row per cart line, 12+
  lines visible at 1366×768 (was ~6), the scanned line flashes, unknown codes turn the search box red with a two-tone
  sound (setting: off / unknown only / every scan), subtotal only when it differs, compact payment status with the
  change currency beside it. Home ("Today", `dashboard.today`): sales, average, profit/margin, credit, debts, last
  14 days chart, needs-attention list linking to the report or settings section, cash per box, items under minimum.
  Catalog: category and stock filters, sortable columns, stock amber at/under minimum; `catalog.list` validated.
  Customers: row opens the statement, "with a balance" filter, sorting, credit limit under the balance. Reports:
  search, recently used, summary tiles, Sales-by-day chart, sortable columns. Polish: role name (not username) in the
  sidebar, "الآن / just now" for a fresh rate, no "صندوق الصندوق ١" (English: "Till T1"), report dates in the screen's
  style, Arabic/English names no longer run together. Tests: `test/dashboard.test.ts`, `test/catalog-list.test.ts`,
  till-name cases in `platform.test.ts`; `tour.spec.ts` adds Home (ar/en), a 13-line basket, an unknown code and a
  filtered catalog. Verified on the developer Mac after merging `main` (PRs #5, #6): `pnpm check` green (141 package
  tests, 93 desktop tests + 3 env-gated skips), all 5 Playwright specs green; tour screenshots reviewed in Arabic and
  English at 1366×768. Still open from round C: receive/pay from the customer list, short new-item form, one
  sub-navigation pattern; remembering report filters per report was not done.
- **UX round 1: sharp edges (2026-12-15)**, DECISIONS T53–T54, branch `ux-sharp-edges`: the open cart (and the purchase
  being typed in) is kept per user across screens, logouts, restarts and power cuts, and removed in the posting
  transaction; after a sale the change stays in the total panel (with Reprint / View) until the next scan; Clear,
  delete item/category, void parked invoice and year-end closing ask first; no more `alert()`; the shop form saves
  with one "Saved"; disabled Post buttons say why (vouchers, stock, stocktake, purchases, year-end); import columns,
  sync conflicts, update and backup states are translated; no sync chip until the till is enrolled. Tests:
  `test/drafts.test.ts`, `e2e/sharp-edges.spec.ts` (screenshots in `test-results/edges/`). Verified after merging
  `main` (item cost, PR #5): `pnpm check` green (141 package tests, 89 desktop tests + 3 env-gated skips), all 5
  Playwright specs green.
  (Mostly done by T81–T90, 2026-12-22; still open: touch-friendly line actions, F1 cheat sheet, Ctrl+K palette, display size,
  cash count by note.) Next rounds proposed to the owner: B faster till (quick-item tiles, parked count, touch-friendly line actions,
  credit visible in Payment, F1 cheat sheet), C simpler back office (receive/pay from the customer list, short new-item
  form, clearer purchase payment, one sub-navigation pattern, catalog filters), D owner surfaces ("Today" home, Ctrl+K
  palette, lock/switch user, display size, cash count by note).
- **Item cost: last cost, average, purchase history, real margins (2026-12-15)**, DECISIONS T51–T52: the item
  form (with `cost.view`) shows last cost (newest purchase invoice, change vs the previous one), average cost and
  stock value above the prices, a hint when last ≠ average, and the profit and margin on the last cost under every
  price. New tabs: *Cost & purchases* (every purchase with cost per piece in USD and the change) and *Sales & margins*
  (every sale at the cost booked that day, with totals). Item list: last cost and margin columns. Purchases: last
  cost under each line's cost; after posting, a *Costs changed — review prices* dialog with *Edit price*. New report
  *Cost changes* (Stock group). Costing itself is unchanged (weighted average, owner's choice). Read-only
  (`services/costs.ts`, `costs.summary`/`costs.item`), no schema or sync change. Tests: `test/costs.test.ts`,
  `packages/core/src/money/margin.test.ts`, `e2e/costs.spec.ts`. Branch `item-cost-history` (PR #5), with `main`
  merged in after batches/Z reports (PR #4); the purchase line shows the last cost under the cost and the batch row below.
- Verified 2026-12-15 on `main` `454f577` (#2, #3 and #4 together; same tree as the PR #2 head that
  was tested): `pnpm check` green (135 package tests, 80 desktop tests; 3 skipped need Postgres or
  `PERF=1`), Playwright e2e 3/3 (app, labels, tour), and both CI jobs green on GitHub.
- **Returns against credit invoices (2026-12-14)**: cash handed back is capped at what the customer paid on
  the invoice (less earlier refunds); the rest comes off their account (DECISIONS T50). The return dialog
  shows paid / on credit / already refunded / most cash to give back. Two new desktop tests; the e2e tour
  now opens this dialog on a partly paid credit invoice (`07e`, `07f` screenshots).
- **Barcode labels (2026-12-14)**, DECISIONS T45–T49: item form → **Generate** (توليد) creates an unused in-store
  EAN-13 for a unit; **Save & print label**. Item list → tick items → **Print labels**: template (with an exact preview),
  unit and quantity per item, label printer or A4 sheet. Settings → Printing: **Label printer** (Windows driver / TSPL /
  ZPL, dpi, gap, rotate, test label) and **Label templates** with a designer (sticker size presets or custom, add any
  product field, drag, resize, font, alignment, prefix text, price level). Tests: `test/labels.test.ts`,
  `src/shared/labels.test.ts`, `src/shared/barcode/barcode.test.ts`, `src/main/printing/labelcmd.test.ts`, and
  `e2e/labels.spec.ts` (Arabic UI, screenshots in `test-results/labels/`; nothing is printed). Merged on
  `main` (PR #3), then merged into the batches/Z-report branch.
- **Open an invoice from a statement or a report (2026-12-14)**, DECISIONS T44: in Customers & suppliers → Statement,
  clicking (or Enter on) a line opens that document read-only; in Reports, document numbers are links to it
  (documents, item movement, serial history, party statement, cash box movement, realised exchange); on the Sale
  screen, rows of Recent invoices (آخر الفواتير) open it too. It shows: items, prices, discounts, batch/serials, returned quantities,
  totals, how it was paid and what went on account; returns and invoices link to each other; reprint for sales.
  Escape now closes only the top dialog. Tests: `test/documents.test.ts`; checked in the built app with Playwright.
- **Batches, expiry dates and serial numbers on documents (2026-12-14)**, DECISIONS T38–T41: purchases,
  purchase returns, opening stock, adjustments and transfers take a batch + expiry and/or serial numbers
  for items that track them; the sale screen shows the batch a line comes from (first to expire by
  default, can be changed) with an expiry warning, and scanning a serial item asks for its serial number
  (Pay waits until every serial line is complete). Returns tick which serials come back. New reports:
  Batches and expiry, Serial number history. Receipts and invoices print batch, expiry and serials.
  No schema or sync change: the data is on document lines. Tests: `test/tracking.test.ts`.
- **X/Z reports print as a receipt (2026-12-14)**, T42: Shift screen buttons print on the receipt printer;
  the Z report prints automatically at shift close when auto-print is on.
- **Sale screen fix (2026-12-14)**: pressing Delete while editing text in the search box also removed the
  selected cart line; Delete now removes a line only when the search box is empty.
- Verified 2026-12-14: `pnpm check` green (135 package tests, 42 desktop tests), Playwright e2e green
  (the tour now scans a serial item, a batch item and opens the batch report), macOS `--dir` package
  built with the new icon.
- **AzizPOS icon (2026-12-14)**, T43: `apps/desktop/build/icon.{png,ico,icns}` from `build/icon-src/*.svg`
  (`scripts/make-icons.py`), used by the Windows installer and the macOS build.
- **Quick customer registration at checkout (2026-12-02)**: F4 or the + beside the customer card opens a
  name + phone form; on F3, a name or number nobody has becomes a new customer with Enter. Warns when the
  phone already belongs to a customer. Codes generated per device; new `party.create` permission for
  cashiers (DECISIONS T37). Phone search ignores spaces and accepts Arabic digits. Unit and e2e tests added.
- **Interface redesign (2026-12-02)**: new design system (tokens, in-house icons, shared components) and
  every screen rebuilt on it (DECISIONS T31–T35). Grouped, collapsible sidebar; calmer top bar. Sale screen:
  the barcode box was collapsed to a sliver by a layout bug and is now the largest control; quantity
  steppers, per-line actions, dark total panel, one large Pay button, icon actions with their F-keys.
  Payment: quick cash amounts and a large change/remaining display. Vouchers: grouped task list with plain
  hints and cash-box balances. Reports: grouped report list, date presets, sticky totals. Settings: side
  sections. Login: user tiles and an on-screen PIN pad. All keyboard shortcuts kept. Checks: `pnpm check`
  green, Playwright e2e green, new `e2e/tour.spec.ts` screenshots every screen in Arabic and English.
- `pnpm --filter @azizpos/desktop dev` works again: it showed a white window because the CSP refused
  Vite's inline React refresh script (DECISIONS T36). The shipped policy is unchanged.
- Bulk SYP repricing (by percent, or to restore a USD margin over cost) with preview, applied with
  `price.edit` and audited; managers can resolve sync conflicts. Screens: rate screen, Settings → Sync.
- Full verification in the new location: 135 package tests (money core 100% coverage), 31 desktop
  tests incl. power-cut and the sync simulation on Postgres, HTTP end to end against `next start`,
  Playwright e2e, cloud and desktop builds.

## Blocked on the owner
- The dashboard owner `azizadmin` (docs/DEPLOYMENT.md §3 step 7) once T74 is merged. Neon is linked and
  production is live (2026-12-17). The Vercel project `sync` (root `apps/cloud`) builds every push to `main` and a
  preview per PR.
- Confirm: supplier balances stay in the purchase document's currency (D10 assumption).
- Code signing decision (docs/DEPLOYMENT.md §5).

## Known limitations
- Below 1280 pixels wide (old 1024×768 monitors) the sale screen leaves about 45 pixels for the item's name: the
  sidebar and the payment panel keep their full width. At 1280 there are about 110: short names show in full, a
  name of more than about 14 letters is cut with "…" (6 of 8 ordinary names in a test).
- Two-rate (buy/sell) mode deferred (D12).
- Batches carry no cost of their own (weighted average per item), and stocktakes count per item, not
  per batch or serial (T38, T40). One batch per document line.
- The 16 px icon is a simplified storefront; check it on the Windows taskbar of the shop PC.
- Receipt vouchers are not tied to invoices, so a customer paying off a debt later does not raise
  the cash a return may give back on that invoice; the rest goes to the account, which can go into
  credit (pay it out with a payment voucher). See T50.
