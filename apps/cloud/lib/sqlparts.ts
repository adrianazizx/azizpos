/**
 * SQL fragments for the dashboard (Postgres). The money ones are the till's own
 * (apps/desktop/src/main/services/sqlparts.ts), so both apps count the same way.
 * Aliases: `dl` = document_lines, `d` = documents.
 */

/** USD equivalent of a line amount stored in its document currency (at the document's own rate). */
export const LINE_USD = `CASE d.currency WHEN 'USD' THEN dl.net ELSE (dl.net * 10000 + d.rate_e4 / 2) / d.rate_e4 END`;
/** Sales returns count negative. */
export const SIGN = `CASE d.type WHEN 'sales_return' THEN -1 ELSE 1 END`;

export const SHOP_TZ = 'Asia/Damascus';

/** The shop's calendar day of a millisecond timestamp expression. */
export const dayOf = (msExpr: string, tzParam: string) => `(to_timestamp((${msExpr}) / 1000.0) AT TIME ZONE ${tzParam})::date`;

// What `normalizeArabic` (packages/core/src/text/arabic.ts) folds or drops, in the same order, so the
// database search matches the till's. Digits first (Arabic-Indic and Persian to 0-9; the Arabic
// decimal and thousands signs and comma to . and ,), because the range of marks removed next
// (U+064B-U+0670, U+065F, U+06D6-U+06ED, tatweel U+0640) contains the Arabic-Indic digits. Then
// alef forms, taa marbuta, alef maqsura and hamza carriers. A test checks it against the JS.
const FOLD_FROM = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫٬،أإآٱةىؤئ';
const FOLD_TO = '01234567890123456789.,,ااااهيوي';
const STRIP = '[ً-ٰٟۖ-ۭـ]';

/** SQL that normalises a text expression the way `normalizeArabic` does (whitespace aside). */
export const foldSql = (expr: string) => `lower(regexp_replace(translate(${expr}, '${FOLD_FROM}', '${FOLD_TO}'), '${STRIP}', '', 'g'))`;
