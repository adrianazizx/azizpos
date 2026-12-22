# Pilot checklist

## Before the first day
- [ ] Vercel on **Pro**; Neon plan with a point-in-time restore window you are happy with.
- [ ] `https://azizpos.vercel.app/api/health` shows `"ok":true` **from the shop's internet connection**.
      This decides whether the shop can reach Vercel at all; if it does not load, stop and choose another host.
- [ ] Dashboard owner created (`create-owner`, docs/DEPLOYMENT.md §3) and able to log in on the phone.
- [ ] Installer runs on the shop PC (Windows 10, 4 GB, hard disk). Note SmartScreen ("More info → Run anyway").
- [ ] Shop set up: name, logo, receipt footer, exchange rate, users with PINs, roles checked.
- [ ] Printer chosen; test receipt prints Arabic correctly; drawer opens on a cash sale.
- [ ] If the drawer does not open with "Windows printer driver", switch to "Raw ESC/POS".
- [ ] Label printer (if used): Settings → Printing → Label printer → Test label; then print a label for a
      real item and scan it at the till.
- [ ] Backup folder on a second disk / USB; "Back up now" works; restore tested once on a spare PC.
- [ ] Items imported (dry run clean), a few items checked by barcode and Arabic name.
- [ ] Customer and supplier opening balances imported and checked against the old system.
- [ ] First till set up as **New shop**, then enrolled: dashboard → Devices → new code; till → Settings → Sync →
      the server address is filled in → enter the code → Enrol. The dashboard lists it; pending goes to 0.
- [ ] First sale: the till's sync chip turns green and the sale shows under Today on the phone.
- [ ] Scanner: scan an item into the invoice, then with the payment window open, then after clicking a line with
      the mouse. All three must add the item. If a scan is typed into a box instead, the scanner is slower than
      40 ms per key: set it to its fastest "inter-character delay" (0) and its suffix to Enter.
- [ ] Any further till: **Join an existing shop** with a new code (only after the first till has synced).
- [ ] A small UPS for the till PC (protects against data loss in a power cut — see ARCHITECTURE.md).

## Day one
- [ ] Open shift with counted cash in both currencies.
- [ ] Sell in USD, in SYP, mixed tenders, change in either currency.
- [ ] Credit sale to a customer; receipt voucher later (in SYP) settles it.
- [ ] Return against an invoice.
- [ ] Return against a partly paid credit invoice: cash back stops at what was paid; the rest comes off
      the customer's balance.
- [ ] Park and resume an invoice.
- [ ] Change the rate (check the confirmation and the dashboard).
- [ ] Close shift: the cashier counts first, then sees the difference; Z report and automatic backup; the phone's
      Cash and shifts page shows the same difference.

## Week one
- [ ] Compare stock and debts with the old system.
- [ ] Power cut test in practice: pull the plug mid-sale on a test day; the app restarts cleanly.
- [ ] Internet off for a day; sync catches up afterwards.
- [ ] Trial balance balances; owner reviews the dashboard on the phone.
