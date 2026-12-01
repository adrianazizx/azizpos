/**
 * Code 128 barcode encoder (for shelf and item labels). Uses code set C for even-length
 * all-digit values (shorter labels) and code set B otherwise. Output is an SVG string.
 */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const START_C = 105;
const STOP = 106;

/** Symbol values (including start, checksum and stop) for a value. */
export function code128Values(value: string): number[] {
  if (value.length === 0) throw new RangeError('Empty barcode');
  const useC = /^\d+$/.test(value) && value.length % 2 === 0;
  const values: number[] = [useC ? START_C : START_B];
  if (useC) {
    for (let i = 0; i < value.length; i += 2) values.push(Number(value.slice(i, i + 2)));
  } else {
    for (const ch of value) {
      const code = ch.charCodeAt(0);
      if (code < 32 || code > 126) throw new RangeError('Code 128-B supports printable ASCII only');
      values.push(code - 32);
    }
  }
  let sum = values[0] as number;
  for (let i = 1; i < values.length; i++) sum += (values[i] as number) * i;
  values.push(sum % 103, STOP);
  return values;
}

/** Bar/space module widths for the whole symbol (quiet zones not included). */
export function code128Modules(value: string): number[] {
  return code128Values(value).flatMap((v) => [...(PATTERNS[v] as string)].map(Number));
}

export function code128Svg(value: string, opts: { moduleWidth?: number; height?: number } = {}): string {
  const mw = opts.moduleWidth ?? 2;
  const h = opts.height ?? 50;
  const modules = code128Modules(value);
  const quiet = 10 * mw;
  let x = quiet;
  let bars = '';
  modules.forEach((w, i) => {
    if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${w * mw}" height="${h}"/>`;
    x += w * mw;
  });
  const width = x + quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}" shape-rendering="crispEdges"><g fill="#000">${bars}</g></svg>`;
}
