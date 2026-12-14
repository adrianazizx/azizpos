/**
 * EAN-13 (the retail barcode on most goods). Used for barcodes the shop generates itself:
 * prefix 20 is GS1's "restricted circulation, in-store" range, so it never collides with a
 * manufacturer's code.
 */
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
/** Parity of the six left digits, chosen by the first digit (which has no bars of its own). */
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Check digit for the first 12 digits: weights 1, 3, 1, 3… from the left. */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new RangeError('EAN-13 needs 12 digits before the check digit');
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export function isEan13(value: string): boolean {
  return /^\d{13}$/.test(value) && ean13CheckDigit(value.slice(0, 12)) === Number(value[12]);
}

/** The 95 modules of the symbol as '1' (bar) and '0' (space), quiet zones not included. */
export function ean13Modules(value: string): string {
  if (!isEan13(value)) throw new RangeError('Not a valid EAN-13');
  const parity = PARITY[Number(value[0])] as string;
  let out = '101';
  for (let i = 1; i <= 6; i++) out += ((parity[i - 1] === 'L' ? L : G)[Number(value[i])] as string);
  out += '01010';
  for (let i = 7; i <= 12; i++) out += R[Number(value[i])] as string;
  return out + '101';
}
