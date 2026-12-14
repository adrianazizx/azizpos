/** SQL fragments shared by reports and cost queries. Aliases: `dl` = document_lines, `d` = documents. */

/** USD equivalent of a line amount stored in its document currency (at the document's own rate). */
export const LINE_USD = `CASE d.currency WHEN 'USD' THEN dl.net ELSE (dl.net * 10000 + d.rate_e4 / 2) / d.rate_e4 END`;
/** Sales returns count negative. */
export const SIGN = `CASE d.type WHEN 'sales_return' THEN -1 ELSE 1 END`;
