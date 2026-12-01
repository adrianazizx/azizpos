import { normalizeDigits } from '../money/format';

/**
 * Normalise Arabic (and Latin) text for search so that common spelling variants match:
 *  - diacritics (tashkeel), superscript alef and tatweel are removed
 *  - alef forms أ إ آ ٱ -> ا ; taa marbuta ة -> ه ; alef maqsura ى -> ي
 *  - hamza on carriers ؤ -> و , ئ -> ي
 *  - Arabic-Indic digits -> 0-9 ; Latin letters lower-cased ; whitespace collapsed
 */
export function normalizeArabic(text: string): string {
  return normalizeDigits(text)
    .replace(/[ً-ٰٟۖ-ۭ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split normalised text into search tokens (letters/digits only). */
export function searchTokens(text: string): string[] {
  return normalizeArabic(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

/**
 * Build an FTS5 MATCH expression: every token must match as a prefix.
 * Tokens are quoted, so user input can never inject FTS syntax.
 */
export function ftsQuery(text: string): string | null {
  const tokens = searchTokens(text);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' AND ');
}
