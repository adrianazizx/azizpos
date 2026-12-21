/**
 * The customer price-check link (DECISIONS T79). A shelf label carries it as a QR code; a phone's
 * camera opens it on the cloud, which shows the item's price in SYP at today's rate.
 *
 * The link holds the item's id, written compactly: the 16 bytes of the UUID as 22 base64url
 * characters, so the QR code stays small (`https://azizpos.vercel.app/p/<22>` is 51 characters).
 * Item ids are UUIDs (v7 for new rows, v5 for seed rows); a v7 id has 74 random bits, so a link
 * cannot be guessed and the labels cannot be listed. No new column, nothing to sync.
 */

export const PRICE_CHECK_PATH = '/p/';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = '[A-Za-z0-9_-]{22}';
const SLUG_RE = new RegExp(`^${SLUG}$`);
/** A full link on any host (a later domain still resolves), or just its path; a trailing slash, query or fragment is ignored. */
const LINK_RE = new RegExp(`^(?:https?://[^/?#\\s]+)?/p/(${SLUG})/?(?:[?#]\\S*)?$`, 'i');
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** The 22-character slug for an item id. Throws for an id that is not a UUID. */
export function priceCheckSlug(itemId: string): string {
  if (!UUID_RE.test(itemId)) throw new RangeError('A price-check link needs a UUID item id');
  // 128 bits, padded with 4 zero bits to 132 = 22 groups of 6.
  let v = BigInt(`0x${itemId.replace(/-/g, '')}`) << 4n;
  let out = '';
  for (let i = 0; i < 22; i++) {
    out = ALPHABET[Number(v & 63n)] + out;
    v >>= 6n;
  }
  return out;
}

/** The item id a slug stands for, or null when it is not one this module made. */
function idFromSlug(slug: string): string | null {
  if (!SLUG_RE.test(slug)) return null;
  let v = 0n;
  for (const c of slug) v = (v << 6n) | BigInt(ALPHABET.indexOf(c));
  if ((v & 15n) !== 0n) return null; // the padding bits are always zero
  const hex = (v >> 4n).toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The full link for an item on the shop's cloud server (`https://azizpos.vercel.app`). */
export function priceCheckUrl(baseUrl: string, itemId: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}${PRICE_CHECK_PATH}${priceCheckSlug(itemId)}`;
}

/** The item id in a scanned or typed price-check link (or a bare slug), else null. */
export function itemIdFromPriceCheck(text: string): string | null {
  const s = text.trim();
  if (SLUG_RE.test(s)) return idFromSlug(s);
  const m = LINK_RE.exec(s);
  return m ? idFromSlug(m[1] as string) : null;
}
