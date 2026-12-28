/** SQL fragments shared by reports and cost queries. Aliases: `dl` = document_lines, `d` = documents. */

/** USD equivalent of a line amount stored in its document currency (at the document's own rate). */
export const LINE_USD = `CASE d.currency WHEN 'USD' THEN dl.net ELSE (dl.net * 10000 + d.rate_e4 / 2) / d.rate_e4 END`;
/**
 * Running costs of the shop: not the cost of goods, discounts or stock and cash differences (those accounts
 * have a role), and not the year-end closing, which empties these accounts. Aliases: `a` = accounts, `d`.
 */
export const OPERATING_EXPENSE = `a.type = 'expense' AND (a.role IS NULL OR a.role = 'expense') AND (d.type IS NULL OR d.type <> 'year_end_closing')`;
/** Sales returns count negative. */
export const SIGN = `CASE d.type WHEN 'sales_return' THEN -1 ELSE 1 END`;
