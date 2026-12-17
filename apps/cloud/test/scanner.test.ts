/**
 * The phone scanner's decoder (T77): the ZXing WebAssembly file the build copies to public/zxing/
 * is the one the library expects, and it reads an EAN-13 drawn with the till's own encoder.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { ean13CheckDigit, ean13Modules } from '../../desktop/src/shared/barcode/ean13';

const req = createRequire(import.meta.url);
const ponyfill = req.resolve('barcode-detector/ponyfill');
const zxReq = createRequire(ponyfill);

describe('barcode decoder', () => {
  it('the wasm file matches the library checksum and decodes an EAN-13', async () => {
    const { ZXING_WASM_SHA256 } = req('barcode-detector/ponyfill') as { ZXING_WASM_SHA256: string };
    const bytes = fs.readFileSync(zxReq.resolve('zxing-wasm/reader/zxing_reader.wasm'));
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
    const zx = zxReq('zxing-wasm/reader') as {
      prepareZXingModule: (o: { overrides: { wasmBinary: ArrayBuffer }; fireImmediately: boolean }) => unknown;
      readBarcodes: (img: { data: Uint8ClampedArray; width: number; height: number }) => Promise<{ text: string; isValid: boolean }[]>;
    };
    await zx.prepareZXingModule({ overrides: { wasmBinary: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }, fireImmediately: true });
    const hits = await zx.readBarcodes({ data, width, height });
    expect(hits.filter((h) => h.isValid).map((h) => h.text)).toContain(code);
  });
});
