/**
 * Copy the barcode decoder (ZXing compiled to WebAssembly) into public/zxing/ so phones load it
 * from this site, never from a CDN (DECISIONS T77). Checks the file against the SHA-256 the
 * library ships, so a wrong or tampered file stops the build. Runs before `next build` / `next dev`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ZXING_WASM_SHA256, ZXING_WASM_VERSION } from 'barcode-detector/ponyfill';

const ponyfill = fileURLToPath(import.meta.resolve('barcode-detector/ponyfill'));
const source = createRequire(ponyfill).resolve('zxing-wasm/reader/zxing_reader.wasm');
const bytes = fs.readFileSync(source);
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
if (sha !== ZXING_WASM_SHA256) {
  console.error(`zxing_reader.wasm ${ZXING_WASM_VERSION}: checksum ${sha} does not match ${ZXING_WASM_SHA256}`);
  process.exit(1);
}
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'zxing');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'zxing_reader.wasm'), bytes);
console.log(`zxing_reader.wasm ${ZXING_WASM_VERSION} copied (${bytes.length} bytes)`);
