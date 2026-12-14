# Decision log

Newest last. Each entry: date, decision, why, and what it affects.

## 2026-11-30 — Owner decisions from the kickoff

| # | Decision | Why / notes |
|---|---|---|
| D1 | Hosting on **free tiers**, **public GitHub repo** | Owner's choice. Vercel's Hobby plan is meant for non-commercial use: move to Pro before the shop relies on the dashboard or sync (pilot checklist item). Public repo: no secrets may ever be committed; CI scans for them. |
| D2 | Region **Frankfurt**: Neon `aws-eu-central-1`, Vercel functions `fra1` | Closest well-supported region to Syria; database and API side by side. |
| D3 | Installers tested by the owner on a **real shop-like PC** (Windows 10, 4 GB, HDD) | The developer machine is a Mac. |
| D4 | Product name **AzizPOS**, app ID **com.azizpos.desktop** | Fixed forever once installed (updates depend on it). |
| D5 | SYP **price rounding step 1.00 new pound** (100 minor), mode nearest | Matches example E1. |
| D6 | SYP **cash rounding step 10.00 new pounds** (1,000 minor), **nearest** | Smallest practical cash amount. USD cash step stays 1 cent. |
| D7 | SYP shown and typed in **new pounds** by default | Old-pound mode is a setting; storage is identical. |
| D8 | **Items are priced in USD.** Per-price currency kept in the data model, default USD | SYP pricing, the repricing tool and the price-impact report stay available but are secondary. |
| D9 | **Invoices are in USD by default**; SYP total shown alongside; cashier can switch a whole invoice to SYP | No per-line rounding drift; sales and USD debts stay exact. |
| D10 | **Customer debts are always kept in USD** at the sale day's rate | Protects against devaluation. Changes example E3 (see CURRENCY_RULES.md). Assumption: supplier balances stay in the purchase document's currency — owner to confirm. |
| D11 | Price-impact flag when USD margin falls **below 10% of cost** | Note: with 10%, example E6 (15.2% margin after the change) is **not** flagged. The test shows both 10% and 20%. |
| D12 | **Two-rate mode deferred.** `exchange_rates.kind` column kept | Owner does not use separate buy/sell rates today. |
| D13 | **One-shot build**: build everything, stop only when blocked (accounts, secrets, decisions) | Owner's choice; replaces the per-milestone stops in the spec. Milestone gates (tests green, no stubs) still apply internally. |

## 2026-11-30 — Technical decisions

| # | Decision | Why |
|---|---|---|
| T1 | **Node 24 LTS** everywhere (local, CI, Vercel) | Electron 45.5 bundles Node 24.22; keeping one major avoids native-module and API surprises. |
| T2 | **TypeScript 6.0.x**, not 7.0 | typescript-eslint 8.74 supports `>=4.8.4 <6.1.0`. Revisit when it supports TS 7. |
| T3 | pnpm 12.23 pinned via `packageManager`; build scripts approved in `pnpm-workspace.yaml` (`allowBuilds`) | Latest stable; pnpm 12 ignores the old `onlyBuiltDependencies`. |
| T4 | Quantities are **integers in thousandths of the base unit** (`qtyE3`) | The spec bans floating point for money only; cartons, dozens and future scale weights need the same safety. |
| T5 | Rounding mode `half-up` means **half away from zero** | A return then rounds exactly like the sale it reverses. |
| T6 | Inventory kept as **total value (USD cents) + quantity** per item; average cost derived | Stock valuation always equals the Inventory account to the cent. |
| T7 | Negative stock: oversold units costed at the last average; a later receipt trues up the difference to COGS | Keeps value at exactly zero when quantity returns to zero. |
| T8 | Settlement arithmetic in exact **"fine" units** (1/10,000 of an SYP minor unit) | USD minor × rate and SYP minor × 10,000 are both exact; one rounding per output. |
| T9 | A payment is **settled** when the remaining balance rounds to zero in SYP cash | SYP is always available in the till; avoids demanding coins that do not exist. |
| T10 | Every journal entry is balanced by construction; any USD residue from converting lines goes to **Rounding Differences** | Spec §7. Property-tested: residue stays within one cash step plus one cent per line. |
| T11 | Customer debts in USD: a SYP sale on credit converts the unpaid balance to USD at the sale rate | D10. |
| T12 | Tax is **price-inclusive**, per-line rate in basis points, default 0 | Retail convention; no tax today. |
| T13 | Document numbers are assigned **at posting**, inside the posting transaction; drafts are unnumbered | Keeps numbering gapless with parked/discarded drafts. |
| T14 | Clock guard also catches clocks set **ahead**: blocked when, at the last sync, the PC clock differed from the server by > 15 min | One future-dated document would otherwise block all later posting. |
| T15 | Master-data sync changes carry **only changed fields** (patches) | Required for last-writer-wins per field. |
| T16 | A parity test keeps the SQLite and Postgres table definitions for synced tables identical | Two Drizzle schemas otherwise drift. |

## 2026-12-01 — Decisions taken while building

| # | Decision | Why |
|---|---|---|
| T17 | **Drafts and parked invoices are local-only** (`drafts` table, JSON) and never sync | Synced documents are then purely insert-only; a parked cart belongs to its till. |
| T18 | **Insert-only is enforced three times**: in code, by SQLite triggers (only `server_seq` may change), and by both sync reducers | Defence in depth for "posted history is never changed". |
| T19 | **Spec change — pull and field protection.** Push returns the server sequence of every change; the till keeps it in its outbox and never lets a pulled change overwrite a field it changed later (pending, or ordered after the pulled change) | Excluding the caller's own changes from pull (spec §12) is safe only with this rule; without it a till could overwrite its own newer edit with an older remote one and diverge. Proven by the sync simulation. |
| T20 | Shop-wide seed rows (branch, chart of accounts, roles, price levels, warehouse, settings) use **deterministic UUIDv5 ids** | Two tills set up offline merge instead of duplicating. |
| T21 | A server-side rejection is kept as a `sync_conflicts` row (with the change) and acknowledged, so one bad change never blocks a till's queue | "Never drop data" without blocking. |
| T22 | Settings are stored wrapped (`{ v: value }`) | A null setting (e.g. clearing the lock date) must be storable. |
| T23 | Desktop tests run **inside Electron's Node** (`ELECTRON_RUN_AS_NODE=1`) | One better-sqlite3 build for both tests and the app; no rebuild juggling. |
| T24 | Relative imports are **extensionless** | Next.js/Turbopack cannot map `.js` imports to `.ts` sources in workspace packages. |
| T25 | The start-up `quick_check` runs in a **worker thread**; only a cheap schema probe blocks start-up | A 700 MB database took 7.7 s to check on an SSD; on the shop's hard disk it would break the 5-second cold-start target. A damaged database switches the app to the recovery screen. |
| T26 | Index `documents(origin_device_id, posted_at)` for the clock guard | Posting was 592 ms at 500k lines because of a full scan; now 15 ms. |
| T27 | Receipts print as HTML through the Windows driver; the ESC/POS driver prints the same HTML as a raster bitmap and pulses the drawer; raw bytes go through winspool via PowerShell | Correct Arabic shaping on both paths without a native printing module. |
| T28 | Dashboard auth: Better Auth (email + password, sessions in Postgres, sign-up disabled, owner created by script); login and sync rate limits are fixed windows in Postgres | Maintained library, no third-party identity provider, works across Vercel instances. |
| T29 | Customer statements and ageing are per currency; ageing matches the balance to the newest charges (first-in-first-out payments) | Standard ageing without per-invoice allocation documents. |
| T30 | `@node-rs/argon2` (N-API, prebuilt) for password and PIN hashing, Argon2id 19 MiB / 2 iterations | Memory-hard (spec §9) with no rebuild for Electron. |

## 2026-12-02 — Interface redesign

| # | Decision | Why |
|---|---|---|
| T31 | **One design system for the renderer**: colour, radius and shadow tokens in `styles.css` (`brand-*`, `ink-*`), component classes in `@layer components`, shared pieces in `components/ui.tsx` (`Section`, `Segmented`, `SideNav`, `MoneyInput`, `PickerButton`, `Badge`, `Stat`, `Callout`, `Empty`) | Screens look and behave the same; utilities can override component classes (they could not before, so e.g. `py-4` on a `.btn` had no effect). |
| T32 | **Icons are drawn in-house** (`components/icons.tsx`, stroke SVG on a 24×24 grid), no icon package | No new dependency, nothing fetched at run time; directional icons mirror in right-to-left. |
| T33 | **Navigation grouped by task** (Selling, Goods, Money, Management) in a dark, collapsible sidebar; the top bar shows only the screen title, the rate, the shift and a sync icon (details in its tooltip) | The flat list of ten text links and the technical status line were the main reasons the app felt hard to use. |
| T34 | Amounts in inputs read left to right with the currency mark at the physical right in both languages (`MoneyInput`) | Matches how amounts are printed ("12.50 $"); a logical `end` placement split the number from its mark in Arabic. |
| T35 | `e2e/tour.spec.ts` seeds a small shop through the app's own API and screenshots every screen (Arabic and English) to `test-results/tour/` | A smoke test that every screen renders without errors, and a before/after record for design work. |
| T36 | **Dev server only**: the CSP (header from the main process and the `index.html` meta, rewritten by a serve-only Vite plugin) also allows inline scripts and blob workers; e2e tests launch Electron with their own `--user-data-dir` | Vite's React refresh preamble is inline, so `pnpm dev` showed a white window; built and packaged apps keep `script-src 'self'`. Own profiles stop a running copy of the app (single-instance lock) from blocking the tests. |
| T37 | **Customers can be added at the till** (F4, or F3 then Enter on an unknown name or number): name and optional phone, code generated per device (`T1-0001`). New permission `party.create`, given to cashiers; editing customers and setting a credit limit still need `party.edit` (a cashier-added customer has no credit limit set). A blank code on the Customers screen is generated the same way | Owner asked for fast customer registration at checkout. The device prefix keeps two offline tills from issuing the same code. Existing shops get `party.create` for the cashier role only by ticking it in Settings → Roles (roles are seeded at setup). |

## 2026-12-14 — Batches, serial numbers, shift receipts, app icon

| # | Decision | Why |
|---|---|---|
| T38 | **Batch, expiry and serial numbers live on document lines** (`batch_no`, `expiry_date`, `serial_no`, columns that already existed and already sync). Stock of a batch or serial = the stock movements of the lines that carry it (`stock_movements.line_id`). One batch per line; serials newline-separated, one per piece. Cost stays per item (weighted average). Logic in `services/tracking.ts` | No new tables, no migration, no sync or parity change; a transfer moves a batch or serial through its one line. Per-batch costing would change the posting rules for little gain in this shop. |
| T39 | **Rules per item flag.** Batch items: a batch number is required coming in (purchase, opening stock, positive adjustment); going out it can be left empty and the first batch to expire with stock is used (FEFO). A known batch keeps its expiry date. Serial items: whole pieces, one serial per piece, no serial twice in a document, an incoming serial must not already be in stock, an outgoing one must be in the warehouse (back office: error). Serials are compared without case, spaces or Arabic-Indic digits | Complete data where it is entered, and no extra clicks at the till for batches. |
| T40 | **At the till, a serial the till does not have is treated like negative stock**: allowed when `sales.allowNegativeStock` is on (the default), otherwise it needs the `stock.adjust` approval. Scanning a serial item opens the serial dialog; Pay waits until every serial line has one serial per piece. Returns tick which serials come back (only ones on the invoice, not yet returned) and go back into the batch they were sold from. Stocktake counts and the import wizard record no batch/serial (`tracking: 'skip'`): those quantities stay untracked | Offline tills may not yet have the purchase that brought a serial in; blocking the sale would be wrong more often than right. Counts are per item. |
| T41 | Reports: **Batches and expiry** (batches with stock, soonest first, days left) and **Serial number history** (every document a serial appeared on). Receipts and A4/A5 invoices print the batch, expiry and serials under the line | Warranty and expiry questions are answered from the till. |
| T42 | **X and Z reports print on the receipt printer** (`print.shiftReport`, template `shiftReportHtml`); the Z report prints automatically at shift close when receipts print automatically. A printer failure never blocks closing | Replaces printing the screen through the browser dialog. |
| T43 | **App icon**: the sidebar's storefront on the brand green, drawn in `build/icon-src/*.svg` (a heavier small-size version for 16–48 px) and rendered to `build/icon.png`, `icon.ico`, `icon.icns` by `scripts/make-icons.py` (Inkscape, Pillow, iconutil). The rendered files are committed | CI and packaging need no image tools. |
| T44 | **Posted documents open read-only from a customer's or supplier's statement from every report that lists document numbers, and from the Sale screen's recent invoices** (report columns name the row field holding the document id, `documentIdField`; a test fails if a report shows numbers without it) (`documents.get` → `services/documents.ts`, `DocumentDialog`): header, item lines with batch/expiry/serials and quantity already returned, account lines, totals with the other-currency equivalent, payments and amount left on account. A return links to its invoice and an invoice to its returns, in the same window. Sales invoices and returns can be reprinted from it. Dialogs can open on top of dialogs: **Escape closes only the innermost one** | The statement shows amounts only; the owner needs to see what was sold without going to the till. Reading needs a signed-in user, like the statement itself. |

## 2026-12-14 — Barcode labels

| # | Decision | Why |
|---|---|---|
| T45 | **Generated barcodes are EAN-13 in the GS1 in-store range: "20" + 10 random digits + check digit** (`catalog.generateBarcode`), retried while the code is already a barcode or an item code; nothing is written until the item is saved, where the existing uniqueness check applies | Tills generate offline and device codes are letters, so no counter fits in 13 digits; 10^10 random values make a clash between two tills before they sync practically impossible. Prefix 20 never collides with a manufacturer's code, and every scanner reads EAN-13. Any other value is drawn as Code 128. |
| T46 | **Label templates are designed by the shop** (sticker size + any product field placed, sized and styled: names, code, barcode, price per level, unit, category, notes, shop name/phone, print date, free text) and **stored as one synced shop setting** (`labels.templates`, `labels.defaultTemplateId`), validated in `services/labels.ts`, edited with `catalog.edit` (owner, manager, stock keeper) | No new synced table or migration. Templates change rarely, so "last save wins" for the whole list is acceptable when two tills edit at the same moment. The audit row keeps template names, not the design. |
| T47 | **One renderer for designer, preview and printer** (`src/shared/labels.ts`, geometry in tenths of a millimetre from the top-left, physical left/right also in Arabic). Barcode bars are a whole number of printer dots wide (3, 2 or 1, the widest that fits) | What the owner designs is what prints; bars of equal width in dots keep cheap 203 dpi printers scannable. |
| T48 | **A separate label printer per till** (`labelPrinterName`, method, dpi, gap, flip in device settings) with three methods: Windows driver (page = sticker size), raw **TSPL** (TSC, Xprinter, Gprinter) and raw **ZPL** (Zebra). Raw methods render the label in Chromium at the printer's dots (zoom corrected for Windows display scaling) and send one bitmap per distinct label; the quantity uses the printer's copy counter | Raw commands need no paper-size setup in Windows and print Arabic correctly (it is part of the image). Labels used to go to the receipt printer at a fixed 50×30 mm. |
| T49 | **A bigger unit (carton) prints only with its own barcode**; a base unit without one prints the item code (a scan of the code finds the base unit) | A carton label carrying the item code would scan as one piece. |

## 2026-12-14 — Returns against invoices sold on credit

| # | Decision | Why |
|---|---|---|
| T50 | **A return against an invoice sold (partly) on credit hands back at most the cash the customer paid on that invoice**, less cash already refunded by its earlier returns; the rest of the return comes off the customer's account automatically. "Paid" = tenders − change on the invoice, each at its own rate, in the invoice currency (a USD invoice uses the stored USD equivalents). The cashier may give back less than the cap (the rest then also goes to the account). Enforced in `postReturnDocument` (`errors.refund_exceeds_paid`); the return dialog shows paid / on credit / already refunded / most cash to give back, and "refund in full" fills only what was paid. Invoices paid in full have no cap. Later receipt vouchers are not tied to invoices, so they do not raise the cap: if the debt was paid off since, the account goes into credit and the shop can pay it out with a payment voucher | Owner: a customer who paid part of a credit invoice must not get back more cash than they paid. Capping by invoice (not by account) keeps it simple and needs no allocation documents (see T29). |

## 2026-12-15 — Item cost: last cost beside the average

| # | Decision | Why |
|---|---|---|
| T51 | **Costing stays weighted average (T6); the item's LAST purchase cost is shown beside it for pricing.** Last cost = the newest `purchase_invoice` (or `opening_stock`, for items never bought) by `doc_date`, then id: Σ line `cost_usd` ÷ Σ base quantity of that item on that document, so a free bonus line lowers it and an SYP invoice counts at its own rate. Previous cost = the document before it; change in bps of the previous. Read-only, derived from posted lines in `services/costs.ts` (`costs.summary`, `costs.item`, report `cost_changes`): no schema, sync, parity or posting change | Owner's choice (2026-12-14) when offered first-in-first-out: keep the average for the books and show "last cost $10, average $7.50". FIFO would change every stock posting rule, and the average is a plain sum of stock movements, so tills that post offline converge whatever order they sync in. |
| T52 | **Margins.** Margin % = profit ÷ price (as in Profit by item). While pricing (item form, item list, review after a purchase) it is the price over the LAST cost of that unit (base cost × unit factor), SYP prices converted at the current rate; red below cost, amber below `currency.marginThresholdBps` of cost (D11). A sale's real margin = its net in USD at the document's rate − the cost booked when it was sold (returns negative); listed per sale on the item's *Sales & margins* tab. All of it needs `cost.view`. After posting a purchase invoice, items whose cost moved are listed with the margin their price leaves on the new cost and an *Edit price* button | The owner sets prices from what goods cost now, and sees that stock bought cheaper and sold before the new purchase kept its higher margin. Cashiers never see cost. |
| T53 | **The open sale and the purchase being typed in are kept per user** in the local `drafts` table (`sales_current:<userId>`, `purchase_current:<userId>`; `services/drafts.ts`), saved ~¼ s after each change and at once when the screen closes, and brought back on the Sale / Purchases screen (the sale re-priced at today's rate, the cashier told if it changed). Posting a sale or purchase, and parking a cart, delete the row **in the same transaction** as the posted document. | Leaving the Sale screen (the rate or shift chip in the top bar), logging out, a crash or a power cut threw the cart away. Drafts are local and never sync (rule 3 unaffected); deleting in the posting transaction means a power cut can never bring back a sale that was already paid. |
| T54 | **Destructive actions ask first** with one shared `useConfirm()` dialog (Enter confirms, Escape cancels): Clear on the Sale screen (only when it has lines), delete item, delete category, void a parked invoice, year-end closing. Screen shortcuts are ignored while any dialog is open (`isDialogOpen()`). The change of the last sale stays in the total panel until the next scan; disabled Post buttons say what is missing; technical labels (import columns, sync conflicts, update and backup states) are translated; the top-bar sync chip shows only once the till is enrolled | Owner asked to simplify and remove surprises: one-click data loss, a change amount that vanished with a 3.5 s toast, buttons greyed out without a reason, raw field names and JSON on screen, and a permanent "sync off" warning on shops that do not use the cloud. |
