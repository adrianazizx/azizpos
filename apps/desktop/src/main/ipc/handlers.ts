/**
 * Every call the renderer can make. One IPC channel; each method validates its input with
 * Zod before touching a service. Services enforce permissions themselves.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { BrowserWindow, dialog } from 'electron';
import { syncConflicts } from '@azizpos/db/sqlite';
import { desc } from 'drizzle-orm';
import type { Runtime } from '../runtime';
import type { Permission } from '../services/permissions';
import { PERMISSIONS } from '../services/permissions';
import { AppError } from '../services/errors';
import * as auth from '../services/auth';
import * as catalog from '../services/catalog';
import * as parties from '../services/parties';
import * as documents from '../services/documents';
import * as sales from '../services/sales';
import * as shifts from '../services/shifts';
import * as inventory from '../services/inventory';
import * as vouchers from '../services/vouchers';
import * as reports from '../services/reports';
import { dashboard } from '../services/dashboard';
import * as printing from '../services/printing';
import * as backup from '../services/backup';
import * as importer from '../services/importer';
import * as exporter from '../services/exporter';
import * as rates from '../services/rates';
import * as clock from '../services/clock';
import * as settings from '../services/settings';
import * as labels from '../services/labels';
import { driverFor } from '../printing/drivers';
import { listAccounts } from '../services/accounts';
import { setupNewShop } from '../services/setup';
import { enrol, finishJoin } from '../services/sync';
import * as repricing from '../services/repricing';
import * as costs from '../services/costs';
import { priceCheckSchema } from '../../shared/sales';
import * as tracking from '../services/tracking';
import { partyOverview } from '../services/partyOverview';
import * as stocktake from '../services/stocktake';
import { dismissSetupProgress, setupProgress } from '../services/setupProgress';

const id = z.object({ id: z.string().min(1) });
const token = z.string().nullable().optional();
const any = z.unknown();

type Handler = (rt: Runtime, args: never, win: BrowserWindow | null) => unknown;
interface Method {
  readonly schema: z.ZodType;
  readonly handler: Handler;
}

function m<S extends z.ZodType>(schema: S, handler: (rt: Runtime, args: z.infer<S>, win: BrowserWindow | null) => unknown): Method {
  return { schema, handler: handler as Handler };
}

const approval = (rt: Runtime, t: string | null | undefined, p: Permission) => rt.takeApproval(t, p);

async function printSaleOutput(rt: Runtime, documentId: string, cash: boolean): Promise<string | null> {
  const dev = settings.getDeviceSettings(rt.ctx);
  const driver = rt.printer();
  try {
    if (dev.autoPrint) await printing.printDocument(rt.ctx, driver, documentId, 'receipt');
    if (cash) await printing.kickDrawerForSale(rt.ctx, driver);
    return null;
  } catch (err) {
    // A printer problem never undoes a posted sale; the cashier can reprint.
    return printProblem(err);
  }
}

/** Why printing failed: a translatable `errors.*` key when it is one of ours, else the printer's own words. */
const printProblem = (err: unknown): string => (err instanceof AppError ? err.code : err instanceof Error ? err.message : String(err));

export const METHODS: Record<string, Method> = {
  /* ---------------- App and setup ---------------- */
  'app.info': m(z.undefined(), (rt) => ({
    version: rt.appVersion,
    db: rt.dbState,
    setUp: rt.dbState.kind === 'ok' ? rt.ctx.isSetUp() : false,
    needsJoin: rt.dbState.kind === 'ok' ? !!rt.ctx.getLocal<boolean>('needsDeviceSeed') : false,
    bootstrapped: rt.dbState.kind === 'ok' ? !!rt.ctx.getLocal<boolean>('bootstrapped') : false,
    identity: rt.dbState.kind === 'ok' && rt.ctx.isSetUp() ? rt.ctx.identity() : null,
    platform: process.platform,
    dataDir: rt.paths.dataDir,
  })),
  'setup.newShop': m(any, async (rt, a) => {
    const r = await setupNewShop(rt.ctx, a);
    return r;
  }),
  'setup.join': m(z.object({ apiUrl: z.url(), code: z.string().min(6) }), async (rt, a) => {
    await enrol(rt.ctx, { apiUrl: a.apiUrl, code: a.code, appVersion: rt.appVersion, vault: rt.vault });
    rt.startSync();
    const s = await rt.engine?.syncNow();
    if (s && s.state !== 'idle') throw new AppError('errors.sync_failed', { reason: s.lastError ?? s.state });
    finishJoin(rt.ctx);
    return { ok: true };
  }),

  'setup.progress': m(z.undefined(), (rt) => setupProgress(rt.ctx, !!rt.vault.get())),
  'setup.dismissProgress': m(z.undefined(), (rt) => dismissSetupProgress(rt.ctx)),

  /* ---------------- Auth ---------------- */
  'auth.loginUsers': m(z.undefined(), (rt) => auth.listLoginUsers(rt.ctx)),
  'auth.login': m(z.object({ username: z.string(), secret: z.string(), kind: z.enum(['password', 'pin']) }), async (rt, a) => {
    const s = await auth.login(rt.ctx, a);
    return { ...s, permissions: [...s.permissions] };
  }),
  'auth.logout': m(z.undefined(), (rt) => auth.logout(rt.ctx)),
  'auth.session': m(z.undefined(), (rt) => (rt.ctx?.session ? { ...rt.ctx.session, permissions: [...rt.ctx.session.permissions] } : null)),
  'auth.approve': m(z.object({ username: z.string(), secret: z.string(), permission: z.enum(PERMISSIONS) }), async (rt, a) => ({ token: rt.storeApproval(await auth.approve(rt.ctx, a)) })),
  'auth.approvers': m(z.object({ permission: z.enum(PERMISSIONS) }), (rt, a) => auth.listApprovers(rt.ctx, a.permission)),
  'auth.changePassword': m(z.object({ current: z.string(), next: z.string() }), (rt, a) => auth.changeOwnPassword(rt.ctx, a)),
  'users.list': m(z.undefined(), (rt) => auth.listUsers(rt.ctx)),
  'users.save': m(any, (rt, a) => auth.saveUser(rt.ctx, a)),
  'roles.list': m(z.undefined(), (rt) => auth.listRoles(rt.ctx)),
  'roles.save': m(any, (rt, a) => auth.saveRole(rt.ctx, a)),
  'permissions.list': m(z.undefined(), () => [...PERMISSIONS]),

  /* ---------------- Settings ---------------- */
  'settings.get': m(z.undefined(), (rt) => ({ shop: settings.getShopSettings(rt.ctx), device: settings.getDeviceSettings(rt.ctx) })),
  'settings.setShop': m(z.object({ key: z.string(), value: z.unknown() }), (rt, a) => {
    rt.ctx.require('settings.manage');
    if (!(a.key in settings.SHOP_DEFAULTS)) throw new AppError('errors.unknown_setting');
    settings.setShopSetting(rt.ctx, a.key as keyof settings.ShopSettings, a.value as never);
  }),
  'settings.setDevice': m(settings.deviceSettingsPatch, (rt, a) => {
    rt.ctx.requireSession();
    const patch: Partial<settings.DeviceSettings> = a;
    if ('apiUrl' in patch || 'syncEnabled' in patch) rt.ctx.require('sync.manage');
    if ('backupDir' in patch) rt.ctx.require('backup.create');
    const next = settings.setDeviceSettings(rt.ctx, patch);
    if ('apiUrl' in patch || 'syncEnabled' in patch) rt.startSync();
    return next;
  }),

  /* ---------------- Rates and clock ---------------- */
  'rates.current': m(z.undefined(), (rt) => rates.currentRate(rt.ctx)),
  'rates.history': m(z.undefined(), (rt) => rates.rateHistory(rt.ctx)),
  'rates.preview': m(z.object({ rateE4: z.number().int().positive() }), (rt, a) => {
    const change = rates.previewRateChange(rt.ctx, a.rateE4);
    const impact = rt.ctx.can('cost.view') ? reports.runReport(rt.ctx, { id: 'price_impact', viewRateE4: a.rateE4 }) : null;
    const unrealised = rt.ctx.can('reports.financial') ? vouchers.unrealisedDifferences(rt.ctx, a.rateE4) : null;
    return { change, impact, unrealisedGainUsd: unrealised?.totalGainUsd ?? null };
  }),
  'rates.set': m(z.object({ rateE4: z.number().int().positive(), note: z.string().max(200).nullable().optional(), approvalToken: token }), (rt, a) =>
    rates.setRate(rt.ctx, { rateE4: a.rateE4, note: a.note ?? null }, approval(rt, a.approvalToken, 'rate.set')),
  ),
  'clock.check': m(z.undefined(), (rt) => clock.checkClock(rt.ctx)),
  'clock.confirm': m(z.object({ approvalToken: token }), (rt, a) => clock.confirmClock(rt.ctx, approval(rt, a.approvalToken, 'clock.override'))),

  /* ---------------- Catalog ---------------- */
  'catalog.search': m(z.object({ query: z.string().max(200), limit: z.number().int().optional(), priceLevelId: z.string().nullable().optional(), includeInactive: z.boolean().optional() }), (rt, a) => catalog.searchItems(rt.ctx, a)),
  'catalog.list': m(catalog.listItemsInput, (rt, a) => catalog.listItems(rt.ctx, a)),
  'catalog.count': m(z.undefined(), (rt) => catalog.countItems(rt.ctx)),
  'catalog.get': m(id, (rt, a) => catalog.getItem(rt.ctx, a.id)),
  'catalog.barcode': m(z.object({ code: z.string().max(64) }), (rt, a) => catalog.lookupBarcode(rt.ctx, a.code)),
  'catalog.save': m(z.object({ item: z.unknown(), approvalToken: token }), (rt, a) => catalog.saveItem(rt.ctx, a.item, approval(rt, a.approvalToken, 'price.edit'))),
  'catalog.generateBarcode': m(z.undefined(), (rt) => catalog.generateBarcode(rt.ctx)),
  'catalog.nextCode': m(z.object({ categoryId: z.string().min(1) }), (rt, a) => catalog.previewItemCode(rt.ctx, a.categoryId)),
  'catalog.barcodeOwners': m(z.object({ barcodes: z.array(z.string().trim().min(1).max(64)).max(50), exceptItemId: z.string().nullable() }), (rt, a) => catalog.barcodeOwners(rt.ctx, a)),
  'catalog.delete': m(id, (rt, a) => catalog.deleteItem(rt.ctx, a.id)),
  'catalog.rebuildSearch': m(z.undefined(), (rt) => {
    rt.ctx.require('catalog.edit');
    return catalog.rebuildSearchIndex(rt.ctx);
  }),
  'costs.summary': m(z.object({ itemIds: z.array(z.string().min(1)).max(500) }), (rt, a) => costs.costSummaries(rt.ctx, a.itemIds)),
  'costs.item': m(id, (rt, a) => costs.itemCostDetail(rt.ctx, a.id)),
  'categories.list': m(z.undefined(), (rt) => catalog.listCategories(rt.ctx)),
  'categories.save': m(any, (rt, a) => catalog.saveCategory(rt.ctx, a)),
  'categories.delete': m(id, (rt, a) => catalog.deleteCategory(rt.ctx, a.id)),
  'priceLevels.list': m(z.undefined(), (rt) => catalog.listPriceLevels(rt.ctx)),
  'priceLevels.save': m(any, (rt, a) => catalog.savePriceLevel(rt.ctx, a)),

  // Buttons for items without a barcode, on the sale screen (T89). Whoever edits items arranges them.
  'quickItems.list': m(z.undefined(), (rt) => {
    rt.ctx.requireSession();
    return catalog.itemHits(rt.ctx, settings.getShopSetting(rt.ctx, 'sales.quickItems'), settings.getShopSetting(rt.ctx, 'sales.defaultPriceLevelId')).filter((i) => i.active);
  }),
  'quickItems.save': m(z.object({ itemIds: z.array(z.string().min(1)).max(48) }), (rt, a) => {
    rt.ctx.require('catalog.edit');
    settings.setShopSetting(rt.ctx, 'sales.quickItems', [...new Set(a.itemIds)]);
  }),

  /* ---------------- Parties ---------------- */
  'parties.list': m(any, (rt, a) => parties.listParties(rt.ctx, (a ?? {}) as Parameters<typeof parties.listParties>[1])),
  'parties.get': m(id, (rt, a) => parties.getParty(rt.ctx, a.id)),
  'parties.save': m(any, (rt, a) => parties.saveParty(rt.ctx, a)),
  'parties.quickAdd': m(parties.quickCustomerInput, (rt, a) => parties.quickAddCustomer(rt.ctx, a)),
  'parties.byPhone': m(z.object({ phone: z.string().max(40) }), (rt, a) => parties.findCustomersByPhone(rt.ctx, a.phone)),
  'parties.statement': m(z.object({ partyId: z.string(), currency: z.enum(['USD', 'SYP']), from: z.number().nullable().optional(), to: z.number().nullable().optional() }), (rt, a) => parties.partyStatement(rt.ctx, a)),
  'documents.get': m(id, (rt, a) => documents.documentDetail(rt.ctx, a.id)),
  'documents.list': m(documents.listInput, (rt, a) => documents.listDocuments(rt.ctx, a)),
  'parties.overview': m(id, (rt, a) => partyOverview(rt.ctx, a.id)),

  /* ---------------- Sales ---------------- */
  'sales.price': m(any, (rt, a) => sales.priceCart(rt.ctx, a)),
  'sales.checkPrices': m(priceCheckSchema, (rt, a) => costs.checkLinePrices(rt.ctx, a)),
  'sales.preview': m(z.object({ cart: z.unknown(), payment: z.unknown() }), (rt, a) => sales.previewPayment(rt.ctx, a.cart, a.payment)),
  'sales.post': m(
    z.object({
      cart: z.unknown(),
      payment: z.unknown(),
      approvals: z.object({ discount: token, priceOverride: token, credit: token, creditOverLimit: token, negativeStock: token }).partial().optional(),
    }),
    async (rt, a) => {
      const t = a.approvals ?? {};
      const r = sales.postSaleDocument(rt.ctx, a.cart, a.payment, {
        discount: approval(rt, t.discount, 'sale.discount_above_limit'),
        priceOverride: approval(rt, t.priceOverride, 'sale.price_override'),
        credit: approval(rt, t.credit, 'sale.credit'),
        creditOverLimit: approval(rt, t.creditOverLimit, 'sale.credit_over_limit'),
        negativeStock: approval(rt, t.negativeStock, 'stock.adjust'),
      });
      const cash = r.settlement.tenders.length > 0;
      const printError = await printSaleOutput(rt, r.id, cash);
      return { id: r.id, number: r.number, change: r.settlement.change?.money ?? null, debt: r.settlement.debt?.money ?? null, printError };
    },
  ),
  'sales.park': m(z.object({ cart: z.unknown(), label: z.string().max(60).nullable().optional() }), (rt, a) => sales.parkCart(rt.ctx, a.cart, a.label ?? null)),
  'sales.parked': m(z.undefined(), (rt) => sales.listParked(rt.ctx)),
  'sales.saveCurrent': m(z.object({ cart: z.unknown() }), (rt, a) => sales.saveCurrentCart(rt.ctx, a.cart)),
  'sales.current': m(z.undefined(), (rt) => sales.currentCart(rt.ctx)),
  'sales.resume': m(id, (rt, a) => sales.resumeParked(rt.ctx, a.id)),
  'sales.voidDraft': m(z.object({ id: z.string(), approvalToken: token }), (rt, a) => sales.voidDraft(rt.ctx, a.id, approval(rt, a.approvalToken, 'sale.void_draft'))),
  'sales.findInvoice': m(z.object({ ref: z.string().min(1) }), (rt, a) => sales.findInvoice(rt.ctx, a.ref)),
  'sales.searchInvoices': m(z.object({ query: z.string().max(80) }), (rt, a) => sales.searchInvoices(rt.ctx, a.query)),
  'sales.return': m(z.object({ input: z.unknown(), approvalToken: token }), async (rt, a) => {
    const r = sales.postReturnDocument(rt.ctx, a.input, approval(rt, a.approvalToken, 'sale.return'));
    const printError = await printSaleOutput(rt, r.id, r.settlement.tenders.length > 0);
    return { id: r.id, number: r.number, printError };
  }),
  'sales.recent': m(z.undefined(), (rt) => sales.recentSales(rt.ctx)),

  /* ---------------- Shifts ---------------- */
  'shifts.current': m(z.undefined(), (rt) => (rt.ctx.isSetUp() ? shifts.currentShift(rt.ctx) : null)),
  'shifts.open': m(z.object({ counts: z.unknown(), confirmedRateE4: z.number().nullable().optional() }), (rt, a) => shifts.openShift(rt.ctx, a)),
  'shifts.report': m(z.object({ id: z.string().optional() }), (rt, a) => shifts.visibleShiftReport(rt.ctx, a.id)),
  'shifts.checkCounts': m(z.object({ counts: z.unknown() }), (rt, a) => shifts.checkCounts(rt.ctx, a.counts)),
  'shifts.close': m(z.object({ counts: z.unknown(), approvalToken: token }), async (rt, a) => {
    const report = shifts.closeShift(rt.ctx, { counts: a.counts }, approval(rt, a.approvalToken, 'shift.manage'));
    // Automatic backup at shift close (spec §14). Failure is reported, never blocks closing.
    let backupError: string | null = null;
    try {
      await backup.createBackup(rt.ctx, 'shift-close', rt.appVersion);
    } catch (e) {
      backupError = e instanceof Error ? e.message : String(e);
    }
    // The Z report prints like a receipt when receipts print automatically. Never blocks closing.
    let printError: string | null = null;
    if (settings.getDeviceSettings(rt.ctx).autoPrint) {
      try {
        await printing.printShiftReport(rt.ctx, rt.printer(), report.shift.id);
      } catch (e) {
        printError = printProblem(e);
      }
    }
    void rt.engine?.syncNow();
    return { report, backupError, printError };
  }),
  'shifts.list': m(z.undefined(), (rt) => shifts.listShifts(rt.ctx)),

  /* ---------------- Purchasing and stock ---------------- */
  'purchases.preview': m(any, (rt, a) => inventory.previewPurchase(rt.ctx, a)),
  'purchases.saveCurrent': m(z.object({ form: z.record(z.string(), z.unknown()).nullable() }), (rt, a) => inventory.saveCurrentPurchase(rt.ctx, a.form)),
  'purchases.current': m(z.undefined(), (rt) => inventory.currentPurchase(rt.ctx)),
  'purchases.post': m(z.object({ input: z.unknown(), approvalToken: token }), (rt, a) => inventory.postPurchaseDocument(rt.ctx, a.input, approval(rt, a.approvalToken, 'purchase.post'))),
  'stock.adjust': m(z.object({ input: z.unknown(), approvalToken: token }), (rt, a) => inventory.postAdjustmentDocument(rt.ctx, a.input, approval(rt, a.approvalToken, 'stock.adjust'))),
  'stock.transfer': m(any, (rt, a) => inventory.postTransferDocument(rt.ctx, a)),
  'stocktake.current': m(z.undefined(), (rt) => stocktake.currentStocktake(rt.ctx)),
  'stocktake.start': m(stocktake.startInput, (rt, a) => stocktake.startStocktake(rt.ctx, a)),
  'stocktake.count': m(stocktake.countInput, (rt, a) => stocktake.countItem(rt.ctx, a)),
  'stocktake.scan': m(z.object({ code: z.string().min(1).max(64), add: z.boolean() }), (rt, a) => stocktake.scanCount(rt.ctx, a)),
  'stocktake.post': m(z.object({ notes: z.string().max(1000).nullable().optional(), approvalToken: token }), (rt, a) => stocktake.postCurrentStocktake(rt.ctx, a.notes ?? null, approval(rt, a.approvalToken, 'stocktake.post'))),
  'stocktake.discard': m(z.undefined(), (rt) => stocktake.discardStocktake(rt.ctx)),
  'warehouses.list': m(z.undefined(), (rt) => inventory.listWarehouses(rt.ctx)),
  'tracking.stock': m(z.object({ itemId: z.string().min(1), warehouseId: z.string().nullable().optional() }), (rt, a) => {
    rt.ctx.requireSession();
    return tracking.trackingStock(rt.ctx, a.itemId, inventory.warehouseOrDefault(rt.ctx, a.warehouseId));
  }),
  'warehouses.save': m(any, (rt, a) => inventory.saveWarehouse(rt.ctx, a)),

  /* ---------------- Vouchers and books ---------------- */
  'vouchers.settlement': m(z.object({ input: z.unknown(), approvalToken: token }), (rt, a) => vouchers.postSettlementVoucher(rt.ctx, a.input, approval(rt, a.approvalToken, 'voucher.post'))),
  'vouchers.expense': m(z.object({ input: z.unknown(), approvalToken: token }), (rt, a) => vouchers.postExpenseVoucher(rt.ctx, a.input, approval(rt, a.approvalToken, 'voucher.post'))),
  'vouchers.cashTransfer': m(any, (rt, a) => vouchers.postCashTransferVoucher(rt.ctx, a)),
  'vouchers.exchange': m(any, (rt, a) => vouchers.postCurrencyExchangeVoucher(rt.ctx, a)),
  'vouchers.reverse': m(z.object({ input: z.unknown(), approvalToken: token }), (rt, a) => vouchers.reverseVoucher(rt.ctx, a.input, approval(rt, a.approvalToken, 'journal.post'))),
  'vouchers.recent': m(z.undefined(), (rt) => vouchers.recentVouchers(rt.ctx)),
  'vouchers.journal': m(any, (rt, a) => vouchers.postJournalVoucher(rt.ctx, a)),
  'vouchers.openingBalances': m(any, (rt, a) => vouchers.postOpeningBalancesDocument(rt.ctx, a)),
  'books.unrealised': m(z.object({ rateE4: z.number().int().positive().optional() }), (rt, a) => {
    rt.ctx.require('reports.financial');
    return vouchers.unrealisedDifferences(rt.ctx, a.rateE4);
  }),
  'books.revalue': m(z.object({ approvalToken: token }), (rt, a) => vouchers.postRevaluationDocument(rt.ctx, approval(rt, a.approvalToken, 'journal.post'))),
  'books.yearEnd': m(z.object({ yearEndDate: z.number().int(), approvalToken: token }), (rt, a) => vouchers.postYearEnd(rt.ctx, { yearEndDate: a.yearEndDate }, approval(rt, a.approvalToken, 'lockdate.set'))),
  'books.lockDate': m(z.object({ lockDate: z.number().int().nullable(), approvalToken: token }), (rt, a) => vouchers.setLockDate(rt.ctx, a.lockDate, approval(rt, a.approvalToken, 'lockdate.set'))),
  'books.accounts': m(z.undefined(), (rt) => listAccounts(rt.ctx)),
  'books.cashBoxes': m(z.undefined(), (rt) => vouchers.listCashBoxes(rt.ctx)),
  'books.expenseAccounts': m(z.undefined(), (rt) => vouchers.expenseAccounts(rt.ctx)),

  /* ---------------- Reports and export ---------------- */
  'dashboard.today': m(z.undefined(), (rt) => dashboard(rt.ctx)),
  'reports.run': m(any, (rt, a) => reports.runReport(rt.ctx, a)),
  'reports.export': m(
    z.object({ params: z.unknown(), format: z.enum(['xlsx', 'pdf']), labels: z.object({ title: z.string(), headers: z.record(z.string(), z.string()), values: z.record(z.string(), z.string()).optional(), lang: z.enum(['ar', 'en']), sypUnit: z.enum(['new', 'old']) }) }),
    async (rt, a, win) => {
      const report = reports.runReport(rt.ctx, a.params);
      const safe = a.labels.title.replace(/[\\/:*?"<>|]/g, '-');
      const r = await dialog.showSaveDialog(win ?? undefined!, { defaultPath: `${safe}.${a.format}`, filters: [{ name: a.format.toUpperCase(), extensions: [a.format] }] });
      if (r.canceled || !r.filePath) return null;
      if (a.format === 'xlsx') await exporter.reportToXlsx(report, a.labels, r.filePath);
      else {
        const html = exporter.reportHtml(report, a.labels);
        const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
        try {
          await w.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`);
          fs.writeFileSync(r.filePath, await w.webContents.printToPDF({ landscape: report.columns.length > 6, pageSize: 'A4', printBackground: true }));
        } finally {
          w.destroy();
        }
      }
      return r.filePath;
    },
  ),

  /* ---------------- Printing and drawer ---------------- */
  'print.shiftReport': m(z.object({ id: z.string().nullable().optional() }), (rt, a) => printing.printShiftReport(rt.ctx, rt.printer(), a.id ?? null)),
  'print.preview': m(z.object({ id: z.string(), format: z.enum(['receipt', 'A4', 'A5']) }), (rt, a) => printing.documentHtml(rt.ctx, a.id, a.format)),
  'print.document': m(z.object({ id: z.string(), format: z.enum(['receipt', 'A4', 'A5']), copy: z.boolean().optional() }), (rt, a) => printing.printDocument(rt.ctx, rt.printer(), a.id, a.format, { copy: a.copy ?? true })),
  'print.statement': m(z.object({ partyId: z.string(), currency: z.enum(['USD', 'SYP']), from: z.number().nullable().optional(), to: z.number().nullable().optional() }), async (rt, a) => {
    const html = printing.statementDocHtml(rt.ctx, a);
    await rt.printer().print({ html, printerName: settings.getDeviceSettings(rt.ctx).printerName, page: 'A4' });
  }),
  'print.labels': m(printing.printLabelsInput, (rt, a) => printing.printLabels(rt.ctx, rt.labelPrinter(), driverFor('html'), a)),
  'print.labelPreview': m(
    z.object({ templateId: z.string().max(60).nullable().optional(), template: z.unknown().optional(), itemId: z.string().nullable().optional(), unitId: z.string().nullable().optional() }),
    (rt, a) => printing.labelPreviewUrl(rt.ctx, a),
  ),
  'print.testLabel': m(z.object({ templateId: z.string().max(60).nullable().optional() }), (rt, a) => printing.printTestLabel(rt.ctx, rt.labelPrinter(), a.templateId ?? null)),
  'labels.saveTemplate': m(z.object({ template: z.unknown() }), (rt, a) => labels.saveLabelTemplate(rt.ctx, a.template)),
  'labels.deleteTemplate': m(id, (rt, a) => labels.deleteLabelTemplate(rt.ctx, a.id)),
  'labels.setDefault': m(id, (rt, a) => labels.setDefaultLabelTemplate(rt.ctx, a.id)),
  'labels.itemData': m(z.object({ itemId: z.string(), unitId: z.string().nullable().optional() }), (rt, a) => {
    rt.ctx.requireSession();
    return labels.labelItemData(rt.ctx, a.itemId, a.unitId, settings.getDeviceSettings(rt.ctx).language);
  }),
  'print.printers': m(z.undefined(), async (_rt, _a, win) => (win ? (await win.webContents.getPrintersAsync()).map((p) => ({ name: p.name, displayName: p.displayName, isDefault: (p as { isDefault?: boolean }).isDefault ?? false })) : [])),
  'drawer.open': m(z.object({ reason: z.string().max(200).nullable().optional(), approvalToken: token }), (rt, a) => printing.openDrawerNoSale(rt.ctx, rt.printer(), a.reason ?? null, approval(rt, a.approvalToken, 'drawer.open_no_sale'))),

  /* ---------------- Backup, restore, export everything ---------------- */
  'backup.create': m(z.undefined(), (rt) => backup.createBackup(rt.ctx, 'manual', rt.appVersion)),
  'backup.list': m(z.undefined(), (rt) => ({ dir: backup.backupDir(rt.ctx), files: backup.listBackupFiles(backup.backupDir(rt.ctx)), history: backup.backupHistory(rt.ctx) })),
  'backup.chooseDir': m(z.undefined(), async (rt, _a, win) => {
    rt.ctx.require('backup.create');
    const r = await dialog.showOpenDialog(win ?? undefined!, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    settings.setDeviceSettings(rt.ctx, { backupDir: r.filePaths[0] });
    return r.filePaths[0];
  }),
  'backup.pickFile': m(z.undefined(), async (rt, _a, win) => {
    const r = await dialog.showOpenDialog(win ?? undefined!, { defaultPath: rt.dbState.kind === 'ok' ? backup.backupDir(rt.ctx) : rt.paths.defaultBackupDir, filters: [{ name: 'AzizPOS backup', extensions: ['gz'] }], properties: ['openFile'] });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  }),
  'backup.verify': m(z.object({ file: z.string() }), async (_rt, a) => {
    const v = await backup.verifyBackup(a.file);
    fs.rmSync(v.tempDbFile, { force: true });
    return v.manifest;
  }),
  'backup.restore': m(z.object({ file: z.string() }), async (rt, a) => {
    // Restoring is allowed without a session only when the database is damaged (recovery).
    if (rt.dbState.kind === 'ok') rt.ctx.require('backup.restore');
    await rt.restore(a.file);
    return { ok: true };
  }),
  'backup.exportAll': m(z.undefined(), async (rt, _a, win) => {
    const r = await dialog.showSaveDialog(win ?? undefined!, { defaultPath: `azizpos-export-${new Date().toISOString().slice(0, 10)}.xlsx` });
    if (r.canceled || !r.filePath) return null;
    return exporter.exportEverything(rt.ctx, r.filePath);
  }),

  /* ---------------- Import ---------------- */
  'import.pickFile': m(z.undefined(), async (rt, _a, win) => {
    rt.ctx.require('import.run');
    const r = await dialog.showOpenDialog(win ?? undefined!, { filters: [{ name: 'Excel / CSV', extensions: ['xlsx', 'csv', 'txt'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return { file: r.filePaths[0], name: path.basename(r.filePaths[0]), sheets: await importer.previewImportFile(r.filePaths[0]) };
  }),
  'import.guess': m(z.object({ target: z.enum(['items', 'customers', 'suppliers']), headers: z.array(z.string()) }), (_rt, a) => importer.guessMapping(a.target, a.headers)),
  'import.dryRun': m(z.object({ file: z.string(), options: z.unknown() }), (rt, a) => importer.dryRunImport(rt.ctx, a.file, a.options)),
  'import.run': m(z.object({ file: z.string(), options: z.unknown() }), (rt, a, win) => importer.runImport(rt.ctx, a.file, a.options, (done, total) => win?.webContents.send('event', { type: 'import-progress', done, total }))),

  /* ---------------- Sync ---------------- */
  'sync.status': m(z.undefined(), (rt) => ({ status: rt.syncStatus, pending: rt.ctx?.isSetUp() ? rt.ctx.repo.pendingCount() : 0, device: settings.getDeviceSettings(rt.ctx), enrolled: !!rt.vault.get() })),
  'sync.now': m(z.undefined(), async (rt) => (rt.engine ? rt.engine.syncNow() : null)),
  'sync.enrol': m(z.object({ apiUrl: z.url(), code: z.string().min(6) }), async (rt, a) => {
    await enrol(rt.ctx, { apiUrl: a.apiUrl, code: a.code, appVersion: rt.appVersion, vault: rt.vault });
    rt.startSync();
    return rt.engine?.syncNow() ?? null;
  }),
  'sync.conflicts': m(z.undefined(), (rt) => rt.ctx.db.select().from(syncConflicts).orderBy(desc(syncConflicts.createdAt)).limit(200).all()),
  'sync.resolveConflict': m(z.object({ id: z.string(), resolution: z.string().min(1).max(500) }), (rt, a) => repricing.resolveConflict(rt.ctx, a)),
  'reprice.preview': m(any, (rt, a) => repricing.previewReprice(rt.ctx, a)),
  'reprice.apply': m(z.object({ input: z.unknown(), approvalToken: token }), (rt, a) => repricing.applyReprice(rt.ctx, a.input, approval(rt, a.approvalToken, 'price.edit'))),
  'sync.online': m(z.object({ online: z.boolean() }), (rt, a) => {
    if (a.online) rt.engine?.onReconnect();
  }),
};

export async function dispatch(rt: Runtime, method: string, args: unknown, win: BrowserWindow | null): Promise<unknown> {
  const def = METHODS[method];
  if (!def) throw new AppError('errors.unknown_method', { method });
  if (rt.dbState.kind !== 'ok' && !['app.info', 'backup.pickFile', 'backup.verify', 'backup.restore'].includes(method)) throw new AppError('errors.database_unavailable');
  const parsed = def.schema.parse(args);
  return await def.handler(rt, parsed as never, win);
}
