/**
 * The phone scanner's decoder (T77): the ZXing WebAssembly file the build copies to public/zxing/
 * is the one the library expects, and it reads an EAN-13 and a price-check QR code (T79) drawn
 * with the till's own encoders.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { itemIdFromPriceCheck, priceCheckUrl } from '@azizpos/core';
import { ean13CheckDigit, ean13Modules } from '../../desktop/src/shared/barcode/ean13';
import { QR_QUIET_ZONE, qrSymbol } from '../../desktop/src/shared/barcode/qr';

const req = createRequire(import.meta.url);
const ponyfill = req.resolve('barcode-detector/ponyfill');
const zxReq = createRequire(ponyfill);
const wasm = () => fs.readFileSync(zxReq.resolve('zxing-wasm/reader/zxing_reader.wasm'));

type Image = { data: Uint8ClampedArray; width: number; height: number };
async function decode(img: Image): Promise<string[]> {
  const bytes = wasm();
  const zx = zxReq('zxing-wasm/reader') as {
    prepareZXingModule: (o: { overrides: { wasmBinary: ArrayBuffer }; fireImmediately: boolean }) => unknown;
    readBarcodes: (img: Image) => Promise<{ text: string; isValid: boolean }[]>;
  };
  await zx.prepareZXingModule({ overrides: { wasmBinary: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }, fireImmediately: true });
  return (await zx.readBarcodes(img)).filter((h) => h.isValid).map((h) => h.text);
}

describe('barcode decoder', () => {
  it('the wasm file matches the library checksum and decodes an EAN-13', async () => {
    const { ZXING_WASM_SHA256 } = req('barcode-detector/ponyfill') as { ZXING_WASM_SHA256: string };
    const bytes = wasm();
    expect(crypto.createHash('sha256').update(bytes).digest('hex')).toBe(ZXING_WASM_SHA256);

    const code = `629104150021${ean13CheckDigit('629104150021')}`;
    const modules = ean13Modules(code);
    const quiet = 12;
    const scale = 3;
    const width = (modules.length + 2 * quiet) * scale;
    const height = 60;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y++) {
      for (let m = 0; m < modules.length; m++) {
        if (modules[m] !== '1') continue;
        for (let s = 0; s < scale; s++) {
          const i = (y * width + (quiet + m) * scale + s) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
    expect(await decode({ data, width, height })).toContain(code);
  });

  it('reads the price-check QR code the till prints, back to the item', async () => {
    const itemId = '0193f2a4-7c1e-7b3a-9f4d-2e6c8a1b5d70';
    const url = priceCheckUrl('https://azizpos.vercel.app', itemId);
    const q = qrSymbol(url);
    const scale = 4;
    const side = (q.size + 2 * QR_QUIET_ZONE) * scale;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    q.dark.forEach((row, my) =>
      row.forEach((dark, mx) => {
        if (!dark) return;
        for (let dy = 0; dy < scale; dy++)
          for (let dx = 0; dx < scale; dx++) {
            const i = (((QR_QUIET_ZONE + my) * scale + dy) * side + (QR_QUIET_ZONE + mx) * scale + dx) * 4;
            data[i] = data[i + 1] = data[i + 2] = 0;
          }
      }),
    );
    const texts = await decode({ data, width: side, height: side });
    expect(texts).toEqual([url]);
    expect(itemIdFromPriceCheck(texts[0]!)).toBe(itemId);
  });
});
