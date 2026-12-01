import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { RETAIL, stockQty, unbalancedEntries } from './fixtures';
import { decodeText, dryRunImport, guessMapping, parseCsv, previewImportFile, runImport } from '../src/main/services/importer';
import { lookupBarcode, searchItems } from '../src/main/services/catalog';
import { balancesFor, listParties } from '../src/main/services/parties';
import { exportEverything, reportToXlsx } from '../src/main/services/exporter';
import { runReport } from '../src/main/services/reports';

/** Encode text as Windows-1256 (Arabic) like an old Windows export would. */
function toCp1256(text: string): Buffer {
  const table = new Map<string, number>();
  const dec = new TextDecoder('windows-1256');
  for (let b = 0; b < 256; b++) table.set(dec.decode(Uint8Array.of(b)), b);
  return Buffer.from([...text].map((ch) => table.get(ch) ?? 63));
}

describe('import wizard', () => {
  it('reads a Windows-1256 CSV, guesses columns, dry-runs with row errors, imports, and finds items', async () => {
    const { ctx, dir } = await newShop();
    const csv = [
      'الرمز,اسم المادة,الباركود,الوحدة,الصنف,الكلفة,سعر المبيع,العملة,الكمية',
      'A100,صابون غار,6211000000100,قطعة,منظفات,1.50,2.50,دولار,40',
      'A101,شامبو "زيتون",6211000000101,علبة,منظفات,21000,35000,ل.س,10',
      'A102,,6211000000102,قطعة,,1,2,USD,5',
      'A100,مكرر,,قطعة,,1,2,USD,1',
    ].join('\r\n');
    const file = path.join(dir, 'items.csv');
    fs.writeFileSync(file, toCp1256(csv));
    expect(decodeText(fs.readFileSync(file))).toContain('صابون');

    const [sheet] = await previewImportFile(file);
    const mapping = guessMapping('items', sheet!.headers);
    expect(mapping).toMatchObject({ code: 0, nameAr: 1, barcode: 2, unit: 3, category: 4, cost: 5, price: 6, currency: 7, quantity: 8 });

    const options = { target: 'items' as const, sheet: sheet!.name, mapping, sypUnit: 'old' as const };
    const dry = await dryRunImport(ctx, file, options);
    expect(dry.summary).toEqual({ create: 2, update: 0, skip: 0, error: 2 });
    expect(dry.rows[2]!.errors).toContain('import.err.name_missing');
    expect(dry.rows[3]!.errors).toContain('import.err.duplicate_code');

    await runImport(ctx, file, options);
    const hit = lookupBarcode(ctx, '6211000000101');
    expect(hit).toHaveLength(1);
    expect(searchItems(ctx, { query: 'شامبو' }).map((h) => h.code)).toEqual(['A101']);
    expect(searchItems(ctx, { query: 'زيتون', priceLevelId: RETAIL })[0]!.basePrice).toEqual({ currency: 'SYP', priceE4: 3_500_000 }); // 35,000 old = 350.00 new
    expect(stockQty(ctx, hit[0]!.itemId)).toBe(10_000);
    // Opening stock: 10 x 210.00 SYP = 2,100.00 SYP at 115 = $18.26
    const value = ctx.sqlite.prepare('SELECT SUM(cost_usd) v FROM stock_movements WHERE item_id = ?').get(hit[0]!.itemId) as { v: number };
    expect(value.v).toBe(1_826);
    expect(unbalancedEntries(ctx)).toBe(0);

    // Re-import with updateExisting changes prices but keeps units.
    const again = await dryRunImport(ctx, file, { ...options, updateExisting: true });
    expect(again.summary.update).toBe(2);
  });

  it('imports customers with opening balances per currency from xlsx', async () => {
    const { ctx, dir } = await newShop();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Customers');
    ws.addRows([
      ['code', 'name', 'phone', 'balance usd', 'balance syp'],
      ['C1', 'أبو أحمد', '0933000000', 120.5, 0],
      ['C2', 'محل النور', '', '', 50000],
    ]);
    const file = path.join(dir, 'c.xlsx');
    await wb.xlsx.writeFile(file);
    const [sheet] = await previewImportFile(file);
    const mapping = guessMapping('customers', sheet!.headers);
    expect(mapping).toMatchObject({ code: 0, nameAr: 1, phone: 2, balanceUsd: 3, balanceSyp: 4 });
    await runImport(ctx, file, { target: 'customers', sheet: 'Customers', mapping });
    const parties = listParties(ctx, { query: 'احمد' });
    expect(parties).toHaveLength(1);
    const b = balancesFor(ctx, [parties[0]!.id]).get(parties[0]!.id)!;
    expect(b).toEqual([{ currency: 'USD', ledger: 'receivable', amount: 12_050, usd: 12_050 }]);
    const nour = listParties(ctx, { query: 'النور' })[0]!;
    expect(balancesFor(ctx, [nour.id]).get(nour.id)).toEqual([{ currency: 'SYP', ledger: 'receivable', amount: 5_000_000, usd: 43_478 }]);

    // Exports
    const rep = runReport(ctx, { id: 'trial_balance' });
    await reportToXlsx(rep, { title: 'TB', headers: {}, lang: 'ar', sypUnit: 'new' }, path.join(dir, 'tb.xlsx'));
    const all = await exportEverything(ctx, path.join(dir, 'all.xlsx'));
    expect(all.rows).toBeGreaterThan(50);
    expect(fs.statSync(path.join(dir, 'all.xlsx')).size).toBeGreaterThan(1000);
  });

  it('parses quoted CSV fields and other separators', () => {
    expect(parseCsv('a;b\n"x;1";"he said ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x;1', 'he said "hi"'],
    ]);
  });
});
