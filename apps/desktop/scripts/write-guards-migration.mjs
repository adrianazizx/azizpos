/**
 * Fill a drizzle-kit custom migration with the FTS5 search table and the insert-only
 * triggers. Column lists are read from the generated init migration, so the triggers always
 * cover every column except server_seq.
 *   node scripts/write-guards-migration.mjs drizzle/0000_init.sql drizzle/0001_search_and_guards.sql
 */
import fs from 'node:fs';

const [initFile, outFile] = process.argv.slice(2);
const init = fs.readFileSync(initFile, 'utf8');
const tables = {};
for (const m of init.matchAll(/CREATE TABLE `(\w+)` \(([\s\S]*?)\n\);/g)) {
  tables[m[1]] = [...m[2].matchAll(/^\s*`(\w+)`/gm)].map((c) => c[1]);
}
const INSERT_ONLY = ['documents', 'document_lines', 'document_payments', 'stock_movements', 'journal_entries', 'journal_lines', 'exchange_rates', 'audit_log', 'cash_counts'];
const out = [
  '-- Full-text item search (Arabic-normalised text maintained by the app).',
  "CREATE VIRTUAL TABLE `items_fts` USING fts5(item_id UNINDEXED, body, tokenize = 'unicode61 remove_diacritics 2');",
];
for (const t of INSERT_ONLY) {
  const cols = tables[t].filter((c) => c !== 'server_seq');
  const cond = cols.map((c) => `NEW.\`${c}\` IS NOT OLD.\`${c}\``).join(' OR ');
  out.push('--> statement-breakpoint');
  out.push(`-- ${t} is insert-only: only server_seq may change after insert.`);
  out.push(`CREATE TRIGGER \`${t}_no_update\` BEFORE UPDATE ON \`${t}\` FOR EACH ROW WHEN ${cond} BEGIN SELECT RAISE(ABORT, 'insert-only: ${t} rows cannot be changed'); END;`);
  out.push('--> statement-breakpoint');
  out.push(`CREATE TRIGGER \`${t}_no_delete\` BEFORE DELETE ON \`${t}\` FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'insert-only: ${t} rows cannot be deleted'); END;`);
}
fs.writeFileSync(outFile, out.join('\n') + '\n');
console.log(`wrote ${outFile}`);
